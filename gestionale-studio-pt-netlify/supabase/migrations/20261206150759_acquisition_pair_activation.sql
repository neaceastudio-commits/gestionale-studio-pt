begin;

create table public.acquisition_pair_receipts (
  request_id uuid primary key,
  actor_id text not null,
  command_hash text not null,
  result jsonb not null
);
alter table public.acquisition_pair_receipts enable row level security;
revoke all on public.acquisition_pair_receipts from public, anon, authenticated;
grant select, insert on public.acquisition_pair_receipts to service_role;

create function public.acquisition_pair_activation(
  p_actor_id text, p_request_id uuid, p_command_hash text, p_command jsonb
) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare
  receipt public.acquisition_pair_receipts;
  lead public.acquisizioni;
  draft jsonb;
  client_rows jsonb := '[]'::jsonb;
  pair_rows jsonb;
  client_ids text[] := array[]::text[];
  lead_ids text[];
  slot jsonb;
  appointments jsonb := '[]'::jsonb;
  result jsonb;
  client_id text;
  package_start date;
  updated_count integer;
  total integer;
  used integer;
  day_labels jsonb;
  frequency text;
  now_at timestamptz := clock_timestamp();
begin
  if current_setting('role', true) is distinct from 'service_role' or not exists (
    select 1 from public.operator_effective_roles o
    where o.operator_id = p_actor_id and o.active and exists (
      select 1 from jsonb_array_elements_text(coalesce(to_jsonb(o.system_roles), '[]'::jsonb) || coalesce(to_jsonb(o.legacy_roles), '[]'::jsonb)) r(role)
      where lower(r.role) in ('owner', 'admin', 'administrator', 'amministratore', 'titolare', 'super_admin', 'direzione')
    )
  ) then
    raise exception 'Direzione richiesta' using errcode = '42501';
  end if;

  -- Same ordering as calendar_commit_package, including legacy writes.
  if p_command is not null then
    lock table public.appointments, public.clients, public.operators, public.operator_availability in share row exclusive mode;
  end if;

  select * into receipt from public.acquisition_pair_receipts where request_id = p_request_id;
  if found then
    if receipt.actor_id is distinct from p_actor_id or receipt.command_hash is distinct from p_command_hash then
      raise exception 'La conferma appartiene a un’altra richiesta' using errcode = '42501';
    end if;
    return receipt.result;
  end if;
  if p_command is null then return null; end if;

  if (public.calendar_planning_snapshot()->>'revision') is distinct from p_command->>'revision' then
    return jsonb_build_object('success', false, 'code', 'preview_changed', 'error', 'Il Calendario è cambiato. Aggiorna l’anteprima.');
  end if;

  package_start := (p_command->>'startDate')::date;
  total := (p_command->>'total')::int;
  used := (p_command->>'used')::int;
  if jsonb_array_length(p_command->'leads') is distinct from 2 or total not between 1 and 100
    or used not between 0 and total - 1 or jsonb_array_length(p_command->'slots') is distinct from total - used then
    raise exception 'Piano della coppia non valido';
  end if;
  select array_agg(value->>'id' order by ordinality) into lead_ids
  from jsonb_array_elements(p_command->'leads') with ordinality;
  if lead_ids[1] is not distinct from lead_ids[2] then raise exception 'Servono due lead distinti'; end if;

  select jsonb_agg(value->>'label' order by (value->>'weekday')::int) into day_labels
  from jsonb_array_elements(p_command->'schedule');
  frequency := jsonb_array_length(day_labels)::text || ' volte a settimana';

  for draft in select value from jsonb_array_elements(p_command->'leads') loop
    select * into lead from public.acquisizioni where id = draft->>'id' for update;
    if not found or lead.stato = 'Convertito'
      or coalesce(lead.impressioni, '') ~ '(^|\n)\[ACQUISIZIONE_SEZIONE\] Nutrizione[[:space:]]*($|\n)'
      or not exists (select 1 from unnest(string_to_array(lead.servizi, ',')) s where btrim(s) = 'PT')
      or lead.updated_at is distinct from (draft->>'version')::timestamptz then
      return jsonb_build_object('success', false, 'code', 'preview_changed', 'error', 'Uno dei lead è cambiato o è stato convertito. Ricarica Acquisizione.');
    end if;

    client_id := 'c_acqpair_' || md5(lead.id);
    if exists (
      select 1 from public.clients c
      where c.id = client_id
         or (nullif(lower(btrim(lead.email)), '') = lower(btrim(c.email)))
         or (length(regexp_replace(coalesce(lead.telefono, ''), '[^0-9]', '', 'g')) >= 7 and
             right(regexp_replace(lead.telefono, '[^0-9]', '', 'g'), 10) = right(regexp_replace(c.telefono, '[^0-9]', '', 'g'), 10))
         or (lead.nascita = c.nascita and lower(btrim(lead.nome)) = lower(btrim(c.nome)) and lower(btrim(lead.cognome)) = lower(btrim(c.cognome)))
         or strpos(coalesce(c.notes, ''), '[ACQUISIZIONE-ID ' || lead.id || ']') > 0
    ) then
      return jsonb_build_object('success', false, 'code', 'existing_client', 'error', 'Una delle persone risulta già cliente. Verifica le anagrafiche prima di attivare la coppia.');
    end if;

    client_ids := array_append(client_ids, client_id);
    client_rows := client_rows || jsonb_build_array(jsonb_build_object(
      'id', client_id, 'nome', lead.nome, 'cognome', lead.cognome, 'email', coalesce(lead.email, ''),
      'telefono', coalesce(lead.telefono, ''), 'nascita', lead.nascita, 'active', true,
      'package_types', jsonb_build_array('PT 1:2'), 'tipo_servizio', 'PT 1:2',
      'tipo_abbonamento', p_command->>'packageType', 'stato_abbonamento', 'Attivo',
      'package_frequency', frequency, 'sessioni_pref', frequency, 'giorni_settimana', day_labels,
      'package_start', package_start, 'data_inizio', package_start, 'sessions_total', total, 'sessions_remaining', total - used,
      'pt_assegnato', p_command->>'referentId', 'notes', draft->>'notes',
      'stato_pagamento', draft->>'paymentStatus', 'importo', (draft->>'amount')::numeric,
      'obiettivo', coalesce(nullif(lead.obiettivo_libero, ''), lead.obiettivo, ''),
      'professione', coalesce(lead.professione, ''), 'come', coalesce(lead.come, ''), 'motivazione', lead.motivazione,
      'updated_at', now_at
    ));
  end loop;

  -- Insert both rows before linking the foreign keys. The deferred pair check
  -- reads the final reciprocal links, and every operation uses the normal audit.
  perform public.calendar_audit_write(p_actor_id, 'owner', 'acquisition', p_request_id, 'client', jsonb_build_object('rows', client_rows));
  pair_rows := jsonb_build_array(
    jsonb_build_object('id', client_ids[1], 'pt_partner_id', client_ids[2], 'updated_at', now_at),
    jsonb_build_object('id', client_ids[2], 'pt_partner_id', client_ids[1], 'updated_at', now_at)
  );
  perform public.calendar_audit_write(p_actor_id, 'owner', 'acquisition', p_request_id, 'client', jsonb_build_object('method', 'PATCH', 'rows', pair_rows));

  for slot in select value from jsonb_array_elements(p_command->'slots') loop
    if (slot->>'date')::date < package_start then raise exception 'Seduta precedente al pacchetto'; end if;
    result := public.calendar_audit_write(p_actor_id, 'owner', 'acquisition', p_request_id, 'save', jsonb_build_object('appointment', jsonb_build_object(
      'id', 'a_acqpair_' || md5(p_request_id::text || ':' || (slot->>'date')),
      'client_ids', to_jsonb(client_ids), 'service_id', 'pt12', 'operator_id', slot->>'operatorId',
      'date', slot->>'date', 'start_time', slot->>'startTime', 'duration_min', (slot->>'durationMin')::int,
      'buffer_min', (p_command->>'bufferMin')::int, 'status', 'prenotato',
      'notes', 'Seduta condivisa PT 1:2 da Acquisizione', 'created_at', now_at, 'updated_at', now_at
    )));
    if result->'appointment'->>'id' is null then raise exception 'Conferma seduta incompleta'; end if;
    appointments := appointments || jsonb_build_array(result->'appointment'->>'id');
  end loop;

  update public.acquisizioni set stato = 'Convertito', updated_at = now_at where id = any(lead_ids);
  get diagnostics updated_count = row_count;
  if updated_count <> 2 then raise exception 'Archiviazione della coppia incompleta'; end if;
  result := jsonb_build_object(
    'success', true, 'leadIds', lead_ids, 'clientIds', client_ids, 'appointmentIds', appointments,
    'created', jsonb_array_length(appointments), 'sessionsRemainingChanged', false
  );
  insert into public.acquisition_pair_receipts(request_id, actor_id, command_hash, result)
  values (p_request_id, p_actor_id, p_command_hash, result);
  return result;
end;
$$;

revoke all on function public.acquisition_pair_activation(text, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.acquisition_pair_activation(text, uuid, text, jsonb) to service_role;

commit;
