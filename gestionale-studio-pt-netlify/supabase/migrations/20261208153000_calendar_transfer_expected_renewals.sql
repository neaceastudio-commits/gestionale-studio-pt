CREATE OR REPLACE FUNCTION public.calendar_apply_pt_client_transfer(p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  transfer public.calendar_pt_client_transfers;
  customer public.clients;
  appointment public.appointments;
  proposal public.calendar_expected_renewals;
  before_proposal jsonb;
  next_slots jsonb;
  moved integer := 0;
  preserved integer := 0;
  outcome jsonb;
begin
  -- Calendar writes take these locks in this order. Re-evaluate eligibility
  -- under the locks, including substitute assignments made after scheduling.
  perform set_config('lock_timeout', '5s', true);
  lock table public.appointments, public.clients, public.calendar_expected_renewals in share row exclusive mode;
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
    where a.date >= greatest(transfer.effective_date, (now() at time zone 'Europe/Rome')::date) and a.status = 'prenotato'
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
    where a.date >= greatest(transfer.effective_date, (now() at time zone 'Europe/Rome')::date) and a.status = 'prenotato'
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
  -- Keep the repeating pattern in sync even for proposals with no bookings.
  -- Shared packages and explicitly assigned substitute slots stay as recorded.
  for proposal in
    select r.* from public.calendar_expected_renewals r
    where r.state in ('pending','confirmed')
      and r.client_ids = jsonb_build_array(transfer.client_id)
      and r.plan->>'serviceId' = 'pt11'
      and jsonb_typeof(r.plan->'slots') = 'array'
    order by r.id for update
  loop
    select jsonb_agg(
      case when slot->>'operatorId' = transfer.previous_trainer_id
        then jsonb_set(slot, '{operatorId}', to_jsonb(transfer.new_trainer_id))
        else slot
      end order by position
    ) into next_slots
    from jsonb_array_elements(proposal.plan->'slots') with ordinality as slots(slot, position);
    if next_slots is null or next_slots = proposal.plan->'slots' then
      continue;
    end if;
    before_proposal := to_jsonb(proposal);
    update public.calendar_expected_renewals
      set plan = jsonb_set(plan, '{slots}', next_slots),
          version = version + 1,
          updated_at = clock_timestamp()
      where id = proposal.id returning * into proposal;
    insert into public.calendar_sequence_events(actor_id, proposal_id, before_data, after_data)
      values (transfer.actor_id, proposal.id, before_proposal, to_jsonb(proposal));
  end loop;

  outcome := jsonb_build_object('status','applied','requestId',p_request_id,'effectiveDate',transfer.effective_date,
    'trainerId',transfer.new_trainer_id,'moved',moved,'preserved',preserved);
  update public.calendar_pt_client_transfers set status = 'applied', result = outcome,
    finished_at = clock_timestamp() where request_id = p_request_id;
  return outcome;
end;
$function$;
