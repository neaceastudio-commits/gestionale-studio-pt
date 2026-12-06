-- Replace only future bookings in the previous PT format, within the current
-- packages. The preview and write share the same planning rules.
create function public.calendar_regenerate_pt_schedule(
  p_actor_id text, p_request_id uuid, p_payload jsonb, p_preview boolean
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  target text := p_payload->>'clientId';
  from_day date := (p_payload->>'fromDate')::date;
  first_day date := from_day;
  local_now timestamp := clock_timestamp() at time zone 'Europe/Rome';
  slots jsonb := p_payload->'slots';
  customer public.clients;
  partner public.clients;
  member public.clients;
  members text[];
  service text;
  replaced jsonb;
  replaced_ids text[];
  appointments jsonb := '[]';
  warnings jsonb := '[]';
  balances jsonb := '{}';
  participants jsonb := '{}';
  versions jsonb := '{}';
  notes text;
  capacity int;
  quantity int;
  booking jsonb;
  chosen record;
  saved jsonb := '[]';
  cancelled jsonb := '[]';
  receipt public.calendar_schedule_receipts;
  result jsonb;
  preview_token text;
  successor_id uuid;
  previous_aligning text;
begin
  if current_setting('role', true) is distinct from 'service_role' then
    raise exception 'Service gateway required';
  end if;
  perform public.calendar_audit_read(p_actor_id, '{"action":"regenerate_pt_schedule"}');
  if p_request_id is null or target is null or from_day is null or p_preview is null then
    raise exception 'Pianificazione incompleta';
  end if;
  if jsonb_typeof(slots) is distinct from 'array' or jsonb_array_length(slots) not between 1 and 7 then
    raise exception 'Scegli da uno a sette giorni';
  end if;
  if exists (
    select 1 from jsonb_array_elements(slots) s
    where coalesce(s->>'day', '') !~ '^[0-6]$'
       or coalesce(s->>'time', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  ) or (select count(distinct value->>'day') from jsonb_array_elements(slots)) <> jsonb_array_length(slots) then
    raise exception 'Giorni duplicati oppure orari non validi';
  end if;

  perform set_config('lock_timeout', '5s', true);
  lock table public.appointments, public.clients, public.calendar_expected_renewals in share row exclusive mode;
  select * into receipt from public.calendar_schedule_receipts where request_id = p_request_id;
  if found and not p_preview then
    if receipt.actor_id <> p_actor_id or receipt.payload is distinct from p_payload then
      raise exception 'Identificativo già utilizzato';
    end if;
    return receipt.result;
  end if;
  if from_day < local_now::date then raise exception 'Scegli una data da oggi in poi'; end if;

  select * into customer from public.clients where id = target;
  if customer.active is distinct from true or lower(coalesce(customer.stato_abbonamento, '')) like '%ibern%' then
    raise exception 'Cliente non attivo';
  end if;
  if customer.package_types ? 'PT 1:1' and not (customer.package_types ? 'PT 1:2') then
    service := 'pt11';
    members := array[target];
  elsif customer.package_types ? 'PT 1:2' and not (customer.package_types ? 'PT 1:1') then
    service := 'pt12';
    select * into partner from public.clients where id = customer.pt_partner_id;
    if partner.active is distinct from true or lower(coalesce(partner.stato_abbonamento, '')) like '%ibern%'
       or partner.pt_partner_id is distinct from target
       or not coalesce(partner.package_types ? 'PT 1:2' and not (partner.package_types ? 'PT 1:1'), false)
       or partner.pt_assegnato is distinct from customer.pt_assegnato then
      raise exception 'Servono due clienti attivi associati in coppia con lo stesso PT';
    end if;
    members := array[target, partner.id];
  else
    raise exception 'Seleziona un solo formato PT nel pacchetto';
  end if;
  if not exists (
    select 1 from public.operator_effective_roles o
    cross join lateral jsonb_array_elements_text(coalesce(to_jsonb(o.legacy_roles), '[]') || coalesce(to_jsonb(o.system_roles), '[]')) r
    where o.operator_id = customer.pt_assegnato and o.active and lower(r.value) in ('pt', 'personal_trainer', 'personal trainer')
  ) then raise exception 'Assegna un PT attivo al pacchetto'; end if;

  select coalesce(jsonb_agg(to_jsonb(a) order by a.date, a.start_time, a.id), '[]'),
         coalesce(array_agg(a.id), '{}')
  into replaced, replaced_ids
  from public.appointments a
  where a.status = 'prenotato' and a.date >= from_day and a.date + a.start_time > local_now
    and ((service = 'pt11' and a.service_id = 'pt12' and jsonb_array_length(a.client_ids) = 2)
      or (service = 'pt12' and a.service_id = 'pt11' and jsonb_array_length(a.client_ids) = 1
        and strpos(coalesce(a.notes, ''), 'Recupero individuale da pacchetto PT 1:2') = 0))
    and exists (
      select 1 from public.clients c where c.id = any(members) and a.client_ids ? c.id
        and public.calendar_planning_in_current(to_jsonb(a), to_jsonb(c))
    );
  if cardinality(replaced_ids) > 200 then raise exception 'Troppe lezioni in una sola rigenerazione'; end if;

  for member in select * from public.clients where id = any(members) loop
    select greatest(0, coalesce(member.sessions_remaining, 0) - count(*)::int) into capacity
    from public.appointments a
    where a.status = 'prenotato' and a.client_ids ? member.id and not (a.id = any(replaced_ids))
      and public.calendar_planning_in_current(to_jsonb(a), to_jsonb(member));
    quantity := least(quantity, capacity);
    balances := balances || jsonb_build_object(member.id, capacity);
    versions := versions || jsonb_build_object(member.id, member.updated_at);
    participants := participants || jsonb_build_object(member.id,
      public.calendar_pt_current_link(to_jsonb(member)) || '{"status":"prenotato"}'::jsonb);
    first_day := greatest(first_day, nullif(participants->member.id->>'start', '')::date);
  end loop;
  if quantity is null or quantity = 0 then raise exception 'Nessuna lezione residua da rigenerare per la selezione'; end if;
  if quantity > 100 then raise exception 'Troppe lezioni in una sola rigenerazione'; end if;

  notes := 'Lezione rigenerata dopo il cambio formato PT';
  if service = 'pt12' then
    notes := notes || E'\n[NEACEA-PT-SESSION-V1]' ||
      jsonb_build_object('version', 1, 'rateCents', 1500, 'participants', participants)::text ||
      '[/NEACEA-PT-SESSION-V1]';
  else
    notes := concat_ws(' ', notes,
      '[CICLO-PACCHETTO-ID ' || nullif(participants->target->>'cycleId', '') || ']',
      '[CICLO-PACCHETTO ' || nullif(participants->target->>'start', '') || ']');
  end if;

  for chosen in
    select d.day, (s->>'time')::time as start_time
    from generate_series(0, 729) n
    cross join lateral (select first_day + n as day) d
    join jsonb_array_elements(slots) s on (s->>'day')::int = extract(dow from d.day)
    where d.day + (s->>'time')::time > local_now
      and not exists (
        select 1 from public.appointments a
        where a.date = d.day and a.status <> 'annullato' and not (a.id = any(replaced_ids))
          and not public.calendar_is_provisional(to_jsonb(a)) and a.client_ids ?| members
          and a.start_time < (s->>'time')::time + interval '60 minutes'
          and a.start_time + a.duration_min * interval '1 minute' > (s->>'time')::time
      )
    order by d.day limit quantity
  loop
    booking := jsonb_build_object(
      'id', 'pt_regen_' || p_request_id || '_' || (jsonb_array_length(appointments) + 1),
      'service_id', service, 'client_ids', to_jsonb(members), 'operator_id', customer.pt_assegnato,
      'date', chosen.day, 'start_time', chosen.start_time, 'duration_min', 60,
      'buffer_min', 10, 'status', 'prenotato', 'notes', notes
    );
    appointments := appointments || jsonb_build_array(booking);
    if exists (
      select 1 from public.appointments a
      where a.date = chosen.day and a.status <> 'annullato' and not (a.id = any(replaced_ids))
        and not public.calendar_is_provisional(to_jsonb(a)) and a.operator_id = customer.pt_assegnato
        and a.start_time < chosen.start_time + interval '60 minutes'
        and a.start_time + a.duration_min * interval '1 minute' > chosen.start_time
    ) then warnings := warnings || jsonb_build_array(booking->>'id'); end if;
  end loop;
  if jsonb_array_length(appointments) <> quantity then raise exception 'Non ci sono abbastanza date utili'; end if;

  preview_token := md5(jsonb_build_array(versions, balances, replaced, appointments, warnings)::text);
  result := jsonb_build_object('requestId', p_request_id, 'preview', p_preview, 'previewToken', preview_token,
    'appointments', appointments, 'replaced', replaced, 'warnings', warnings, 'balances', balances);
  if p_preview then return result; end if;
  if p_payload->>'previewToken' is distinct from preview_token then
    raise exception 'La programmazione è cambiata: aggiorna l’anteprima';
  end if;

  for booking in select value from jsonb_array_elements(replaced) loop
    cancelled := cancelled || jsonb_build_array(public.calendar_audit_write(p_actor_id, 'owner', 'calendar', p_request_id, 'save',
      jsonb_build_object('expected', booking, 'appointment', booking || jsonb_build_object(
        'status', 'annullato', 'notes', coalesce(booking->>'notes', '') || E'\n[SOSTITUITA-CAMBIO-FORMATO-PT]'
      ))) -> 'appointment');
  end loop;
  -- Align once for compatible successors. A proposal for the previous PT
  -- format keeps its own history and cannot prevent the new bookings.
  previous_aligning := current_setting('neacea.aligning', true);
  perform set_config('neacea.aligning', 'true', true);
  for booking in select value from jsonb_array_elements(appointments) loop
    saved := saved || jsonb_build_array(public.calendar_audit_write(p_actor_id, 'owner', 'calendar', p_request_id, 'save',
      jsonb_build_object('appointment', booking)) -> 'appointment');
  end loop;
  perform set_config('neacea.aligning', coalesce(previous_aligning, ''), true);
  for successor_id in
    select r.id from public.calendar_expected_renewals r
    where r.state in ('pending', 'confirmed') and r.plan->>'serviceId' = service
      and r.client_ids @> to_jsonb(members) and r.client_ids <@ to_jsonb(members)
      and not exists (
        select 1 from jsonb_array_elements(r.plan->'clients') spec
        join public.clients c on c.id = spec->>'id'
        where spec->'source' is distinct from public.calendar_pt_current_link(to_jsonb(c))
      )
  loop
    perform public.calendar_align_renewal(p_actor_id, 'owner', successor_id);
  end loop;
  result := result || jsonb_build_object('appointments', saved, 'replaced', cancelled);
  insert into public.calendar_schedule_receipts(request_id, actor_id, payload, result)
  values (p_request_id, p_actor_id, p_payload, result);
  return result;
end;
$$;

revoke all on function public.calendar_regenerate_pt_schedule(text,uuid,jsonb,boolean)
  from public, anon, authenticated;
grant execute on function public.calendar_regenerate_pt_schedule(text,uuid,jsonb,boolean)
  to service_role;
