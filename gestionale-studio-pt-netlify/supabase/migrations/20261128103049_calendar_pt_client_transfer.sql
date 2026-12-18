create table public.calendar_pt_client_transfers (
  request_id uuid primary key,
  client_id text not null,
  previous_trainer_id text,
  new_trainer_id text not null,
  actor_id text not null,
  effective_date date not null,
  status text not null default 'pending' check (status in ('pending','applied','failed')),
  result jsonb,
  requested_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz
);
create unique index calendar_pt_client_transfer_one_pending
  on public.calendar_pt_client_transfers(client_id) where status = 'pending';
create index calendar_pt_client_transfer_due
  on public.calendar_pt_client_transfers(effective_date, request_id) where status = 'pending';
alter table public.calendar_pt_client_transfers enable row level security;
revoke all on public.calendar_pt_client_transfers from public, anon, authenticated;
grant select, insert, update on public.calendar_pt_client_transfers to service_role;

create function public.calendar_pt_transfer_has_role(p_operator text, p_roles text[])
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from public.operator_effective_roles o
    cross join lateral jsonb_array_elements_text(
      coalesce(to_jsonb(o)->'system_roles', '[]') || coalesce(to_jsonb(o)->'legacy_roles', '[]')
    ) role_name(value)
    where o.operator_id = p_operator and o.active and lower(role_name.value) = any(p_roles)
  );
$$;

create function public.calendar_apply_pt_client_transfer(p_request_id uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  transfer public.calendar_pt_client_transfers;
  customer public.clients;
  appointment public.appointments;
  moved integer := 0;
  preserved integer := 0;
  outcome jsonb;
begin
  -- Calendar writes take these locks in this order. Re-evaluate eligibility
  -- under the locks, including substitute assignments made after scheduling.
  perform set_config('lock_timeout', '5s', true);
  lock table public.appointments, public.clients in share row exclusive mode;
  select * into strict transfer from public.calendar_pt_client_transfers
    where request_id = p_request_id for update;
  if transfer.status <> 'pending' then return transfer.result; end if;
  if transfer.effective_date > (now() at time zone 'Europe/Rome')::date then
    raise exception 'Il trasferimento decorre da una data futura';
  end if;
  if not public.calendar_pt_transfer_has_role(transfer.actor_id, array['owner','admin','administrator','amministratore','titolare','super_admin','direzione']) then
    raise exception 'La Direzione deve confermare nuovamente il trasferimento';
  end if;
  if not public.calendar_pt_transfer_has_role(transfer.new_trainer_id, array['pt','personal_trainer','personal trainer']) then
    raise exception 'Il nuovo PT non è più attivo';
  end if;
  -- The session journal locks the appointment before the client.
  perform 1 from public.appointments a
    where a.date >= transfer.effective_date and a.status = 'prenotato'
      and a.operator_id = transfer.previous_trainer_id
      and a.service_id in ('pt11','pt12','circuit')
      and to_jsonb(a.client_ids) @> jsonb_build_array(transfer.client_id)
    order by a.id for update;
  select * into customer from public.clients where id = transfer.client_id for update;
  if not found or customer.active is false or nullif(customer.pt_assegnato, '') is distinct from transfer.previous_trainer_id then
    raise exception 'Il cliente o il referente sono cambiati. Ricarica il Calendario e verifica.';
  end if;

  for appointment in
    select a.* from public.appointments a
    where a.date >= transfer.effective_date and a.status = 'prenotato'
      and a.service_id in ('pt11','pt12','circuit')
      and to_jsonb(a.client_ids) @> jsonb_build_array(transfer.client_id)
    order by a.date, a.start_time, a.id
  loop
    if jsonb_array_length(to_jsonb(appointment.client_ids)) <> 1
       or appointment.operator_id is null
       or appointment.operator_id is distinct from transfer.previous_trainer_id
       or exists (select 1 from public.pt_session_records rec where rec.appointment_id = appointment.id) then
      preserved := preserved + 1;
      continue;
    end if;
    if exists (
      select 1 from public.appointments slot where slot.id <> appointment.id and slot.status <> 'annullato'
        and slot.operator_id = transfer.new_trainer_id and slot.date = appointment.date
        and slot.start_time < appointment.start_time + appointment.duration_min * interval '1 minute'
        and slot.start_time + slot.duration_min * interval '1 minute' > appointment.start_time
    ) then
      raise exception 'Il nuovo PT è già occupato per la seduta del % alle %', appointment.date, appointment.start_time;
    end if;
    perform public.calendar_audit_write(transfer.actor_id, 'owner', 'calendar', p_request_id, 'save',
      jsonb_build_object(
        'appointment', to_jsonb(appointment) || jsonb_build_object('operator_id', transfer.new_trainer_id),
        'expected', to_jsonb(appointment)
      ));
    moved := moved + 1;
  end loop;

  perform public.calendar_audit_write(transfer.actor_id, 'owner', 'calendar', p_request_id, 'assignment',
    jsonb_build_object('clientId', transfer.client_id, 'trainerId', transfer.new_trainer_id));
  outcome := jsonb_build_object('status','applied','requestId',p_request_id,'effectiveDate',transfer.effective_date,
    'trainerId',transfer.new_trainer_id,'moved',moved,'preserved',preserved);
  update public.calendar_pt_client_transfers set status = 'applied', result = outcome,
    finished_at = clock_timestamp() where request_id = p_request_id;
  return outcome;
end;
$$;

create function public.calendar_pt_client_transfer(p_actor_id text, p_request_id uuid, p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  payload_client text := nullif(p_payload->>'clientId','');
  previous_trainer text := nullif(p_payload->>'previousTrainerId','');
  next_trainer text := nullif(p_payload->>'trainerId','');
  effective date;
  customer public.clients;
  transfer public.calendar_pt_client_transfers;
begin
  if not public.calendar_pt_transfer_has_role(p_actor_id, array['owner','admin','administrator','amministratore','titolare','super_admin','direzione']) then
    raise exception 'Trasferimento riservato alla Direzione';
  end if;
  if payload_client is null then raise exception 'Seleziona un cliente'; end if;
  if p_payload->>'action' = 'status' then
    select * into transfer from public.calendar_pt_client_transfers where client_id = payload_client
      order by requested_at desc limit 1;
    if not found then return jsonb_build_object('status','none'); end if;
    return coalesce(transfer.result, jsonb_build_object('status',transfer.status,'effectiveDate',transfer.effective_date,
      'trainerId',transfer.new_trainer_id,'requestId',transfer.request_id));
  end if;
  if p_payload->>'action' is distinct from 'schedule' or p_request_id is null or next_trainer is null
    or next_trainer is not distinct from previous_trainer
    or coalesce(p_payload->>'effectiveDate','') !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'Seleziona un nuovo PT e una decorrenza valida';
  end if;
  effective := (p_payload->>'effectiveDate')::date;
  perform set_config('lock_timeout', '5s', true);
  lock table public.appointments, public.clients in share row exclusive mode;
  select * into transfer from public.calendar_pt_client_transfers where request_id = p_request_id;
  if found then
    if (transfer.actor_id, transfer.client_id, transfer.previous_trainer_id, transfer.new_trainer_id, transfer.effective_date)
      is distinct from (p_actor_id, payload_client, previous_trainer, next_trainer, effective) then
      raise exception 'Identificativo di trasferimento già usato';
    end if;
    return coalesce(transfer.result, jsonb_build_object('status',transfer.status,'effectiveDate',effective,
      'trainerId',next_trainer,'requestId',p_request_id));
  end if;
  if effective < (now() at time zone 'Europe/Rome')::date then raise exception 'La data di decorrenza è già passata'; end if;
  select * into customer from public.clients where id = payload_client;
  if not found or customer.active is false or nullif(customer.pt_assegnato,'') is distinct from previous_trainer then
    raise exception 'Il cliente o il referente sono cambiati. Ricarica il Calendario e verifica.';
  end if;
  if not public.calendar_pt_transfer_has_role(next_trainer, array['pt','personal_trainer','personal trainer']) then
    raise exception 'Seleziona un nuovo PT attivo';
  end if;
  if exists (select 1 from public.calendar_pt_client_transfers where client_id = payload_client and status = 'pending') then
    raise exception 'Per il cliente è già presente un trasferimento programmato';
  end if;
  insert into public.calendar_pt_client_transfers(request_id,client_id,previous_trainer_id,new_trainer_id,actor_id,effective_date)
    values(p_request_id,payload_client,previous_trainer,next_trainer,p_actor_id,effective);
  if effective = (now() at time zone 'Europe/Rome')::date then
    return public.calendar_apply_pt_client_transfer(p_request_id);
  end if;
  return jsonb_build_object('status','pending','effectiveDate',effective,'trainerId',next_trainer,'requestId',p_request_id);
end;
$$;

create function public.calendar_process_pt_client_transfers()
returns void language plpgsql security invoker set search_path = '' as $$
declare
  due record;
  reason text;
begin
  for due in select request_id, effective_date, new_trainer_id from public.calendar_pt_client_transfers
    where status = 'pending' and effective_date <= (now() at time zone 'Europe/Rome')::date
    order by effective_date, request_id limit 20
  loop
    begin
      perform public.calendar_apply_pt_client_transfer(due.request_id);
    exception
      when lock_not_available or deadlock_detected or serialization_failure then
        -- Retry transient database contention in the next Cron run.
        continue;
      when others then
        get stacked diagnostics reason = message_text;
        update public.calendar_pt_client_transfers set status = 'failed', finished_at = clock_timestamp(),
          result = jsonb_build_object('status','failed','requestId',due.request_id,'effectiveDate',due.effective_date,
            'trainerId',due.new_trainer_id,'error',reason)
          where request_id = due.request_id and status = 'pending';
    end;
  end loop;
end;
$$;

revoke all on function public.calendar_pt_transfer_has_role(text,text[]),
  public.calendar_apply_pt_client_transfer(uuid), public.calendar_pt_client_transfer(text,uuid,jsonb),
  public.calendar_process_pt_client_transfers() from public, anon, authenticated;
grant execute on function public.calendar_pt_transfer_has_role(text,text[]),
  public.calendar_apply_pt_client_transfer(uuid), public.calendar_pt_client_transfer(text,uuid,jsonb),
  public.calendar_process_pt_client_transfers() to service_role;
