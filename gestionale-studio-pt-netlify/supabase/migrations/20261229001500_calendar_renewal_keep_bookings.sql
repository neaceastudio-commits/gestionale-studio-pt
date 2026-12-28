-- Historical single-client proposals only. No rights for browser roles.
begin;
create function public.calendar_renewal_keep_bookings(p_actor_id text,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $keep$
declare
 p public.calendar_expected_renewals; c jsonb; spec jsonb; cid text; trainer text; n int;
 original jsonb; slots jsonb; days jsonb; agenda jsonb; first_day text; freq text; oldstart text;
 entry jsonb; raw text; note text; schedule jsonb; book jsonb; patch jsonb; result jsonb;
 rid uuid:=gen_random_uuid(); stamp timestamptz:=clock_timestamp();
begin
 if current_setting('role',true) is distinct from 'service_role' then raise exception 'Service gateway required'; end if;
 perform public.calendar_audit_read(p_actor_id,'{}');
 perform set_config('lock_timeout','4s',true);
 lock table public.appointments, public.clients, public.calendar_expected_renewals,
  public.calendar_expected_renewal_appointments,public.calendar_expected_renewal_clients in share row exclusive mode;
 select * into strict p from public.calendar_expected_renewals where id=(p_payload->>'id')::uuid for update;
 spec:=p.plan#>'{clients,0}'; cid:=spec->>'id'; n:=(spec->>'sessions')::int; oldstart:=p.plan->>'startDate';
 select to_jsonb(x) into strict c from public.clients x where x.id=cid;
 trainer:=c->>'pt_assegnato';
 if p.state is distinct from 'pending' or p.version is distinct from (p_payload->>'version')::int
  or p.plan is distinct from p_payload->'original' or (p_payload->>'stamp')::timestamptz is distinct from (c->>'updated_at')::timestamptz
  or p_payload->'keep' is distinct from 'true'::jsonb or p.plan->>'serviceId' is distinct from 'pt11'
  or p.client_ids is distinct from jsonb_build_array(cid) or p.plan->'clients' is distinct from jsonb_build_array(spec)
  or (p.plan-array['serviceId','clients','startDate','issue','notice','periods','slots'])<>'{}'::jsonb
  or coalesce(p.plan->'periods','[]')<>'[]' or coalesce(p.plan->>'issue','')<>'' or coalesce(p.plan->>'notice','')<>''
  or (oldstart>=(stamp at time zone 'Europe/Rome')::date::text and not exists(
   select from public.appointments a where a.client_ids ? cid and a.service_id in ('pt11','pt12')
    and a.date>=oldstart::date and public.calendar_uses_current_session(to_jsonb(a),c)))
  or spec#>>'{source,cycleId}' is distinct from '' or spec->'source' is distinct from public.calendar_pt_current_link(c)
  or c->>'sessions_remaining' is distinct from '0' or trainer is null or n is null or n not between 1 and 200
  or coalesce(c->>'notes','') ~ '\[/?NEACEA-PACKAGE-LEDGER-V1\]' or c->>'updated_at' is null
  or coalesce(jsonb_array_length(p.plan->'slots'),0) not between 1 and 7
  or exists(select from jsonb_array_elements(p.plan->'slots') s where s->>'duration' is distinct from '60'
    or nullif(s->>'operatorId','') is null or s->>'operatorId' is distinct from p.plan#>>'{slots,0,operatorId}')
  or exists(select from public.calendar_expected_renewal_clients l where l.proposal_id=p.id and l.retired_at is not null)
 then raise exception 'Rinnovo variato. Rileggi la proposta.'; end if;
 select jsonb_agg(to_jsonb(a) order by a.date),min(a.date)::text,
  jsonb_agg(jsonb_build_array(a.id,a.date,left(a.start_time::text,5),a.duration_min,a.operator_id,a.status) order by a.date)
 into original,first_day,agenda from public.appointments a join public.calendar_expected_renewal_appointments m
 on m.appointment_id=a.id where m.proposal_id=p.id;
 if first_day is null or first_day is distinct from p_payload->>'start' or agenda is distinct from p_payload->'agenda'
  or oldstart is null or oldstart>=first_day or oldstart<=spec#>>'{source,start}'
  or jsonb_array_length(original)<>n or (select count(distinct t->>'date') from jsonb_array_elements(original)t)<>n
  or exists(select from jsonb_array_elements(original) t where t->'client_ids' is distinct from p.client_ids
   or t->>'service_id' is distinct from 'pt11' or t->>'status' is distinct from 'prenotato'
   or t->>'operator_id' is distinct from trainer or t->>'duration_min' is distinct from '60'
   or (t->>'date')::date+(t->>'start_time')::time<=stamp at time zone 'Europe/Rome'
   or public.calendar_pt_session(t)->'participants' is distinct from jsonb_build_object(cid,jsonb_build_object(
     'cycleId',spec->>'cycleId','start',oldstart,'status','prenotato'))
   or strpos(coalesce(t->>'notes',''),'[RINNOVO-PREVISTO '||p.id::text||']')=0)
  or exists(select from public.appointments a where a.client_ids ? cid and a.service_id in ('pt11','pt12')
    and public.calendar_uses_current_session(to_jsonb(a),c) and (a.date>=first_day::date
     or nullif(public.calendar_pt_session(to_jsonb(a))#>>array['participants',cid,'cycleId'],'') is not null))
 then raise exception 'Verifica date, trainer e ciclo precedente.'; end if;
 select jsonb_agg(s||jsonb_build_object('operatorId',trainer) order by s->>'day'),
  jsonb_agg((array['Domenica','Lunedì','Martedì','Mercoledì','Giovedì','Venerdì','Sabato'])[1+(s->>'day')::int] order by s->>'day')
 into slots,days from jsonb_array_elements(p.plan->'slots') s;
 freq:=jsonb_array_length(slots)::text||'x settimana';
 note:=c->>'notes';
 raw:=split_part(split_part(note,'[NEACEA-SCHEDULE-V1]',2),'[/NEACEA-SCHEDULE-V1]',1);
 schedule:=raw::jsonb;
 if schedule->'cycle' is distinct from spec->'source' or schedule->>'version' is distinct from '1'
  or regexp_count(note,'\[NEACEA-SCHEDULE-V1\]')<>1 or regexp_count(note,'\[/NEACEA-SCHEDULE-V1\]')<>1
  or exists(select from jsonb_array_elements(schedule->'patterns') h where h->>'from'>oldstart)
  or exists(select from jsonb_array_elements((select h->'slots' from jsonb_array_elements(schedule->'patterns')h
   order by h->>'from' desc limit 1))s where coalesce(s->>'duration','60')<>'60' or coalesce(s->>'operatorId',trainer)<>trainer)
  or (select jsonb_agg(s-'operatorId'-'duration' order by s->>'day') from jsonb_array_elements(slots)s)
   is distinct from (select jsonb_agg(s-'duration'-'operatorId' order by s->>'day') from jsonb_array_elements((
    select h->'slots' from jsonb_array_elements(schedule->'patterns')h order by h->>'from' desc limit 1))s)
 then raise exception 'Controlla gli orari abituali prima di confermare.'; end if;
 schedule:=jsonb_build_object('version',1,'cycle',jsonb_build_object('start',first_day,'cycleId',spec->>'cycleId'),
  'patterns',jsonb_build_array(jsonb_build_object('from',first_day,'slots',(select jsonb_agg(s-'operatorId' order by s->>'day') from jsonb_array_elements(slots)s))));
 note:=regexp_replace(note,'\[CICLO-PACCHETTO\s+[^\]]+\]','','g');
 note:=replace(note,'[NEACEA-SCHEDULE-V1]'||raw||'[/NEACEA-SCHEDULE-V1]','[NEACEA-SCHEDULE-V1]'||schedule::text||'[/NEACEA-SCHEDULE-V1]');
 book:=jsonb_build_object('version',1,'createdAt',stamp,'updatedAt',stamp,'cycles',jsonb_build_array(
  jsonb_build_object('id','legacy_'||cid||'_'||(spec#>>'{source,start}'),'startDate',spec#>>'{source,start}','legacy',true,
   'source','legacy','closedAt',stamp,'sessionsTotal',c->'sessions_total','sessionsRemainingAtClose',0,
   'amount',coalesce((c->>'importo')::numeric,0),'openingPaidAmount',case when c->>'stato_pagamento'='Pagato' then coalesce((c->>'importo')::numeric,0) else 0 end,
   'legacyPaymentStatus',c->>'stato_pagamento','payments','[]'::jsonb),
  jsonb_build_object('id',spec->>'cycleId','source','renewal','sessionDurationMin',60,'legacy',false,'startDate',first_day,
   'createdAt',stamp,'closedAt','','sessionsTotal',n,'amount',spec->'amount','openingPaidAmount',0,'payments','[]'::jsonb,
   'frequency',freq,'days',days,'time',slots#>>'{0,time}','operatorId',trainer,'note','Rinnovo previsto confermato dalla Direzione')));
 patch:=jsonb_build_object('id',cid,'notes',note||E'\n[NEACEA-PACKAGE-LEDGER-V1]\n'||book::text||E'\n[/NEACEA-PACKAGE-LEDGER-V1]',
  'sessions_total',n,'sessions_remaining',n,'package_start',first_day,'data_conferma',first_day,
  'package_frequency',freq,'giorni_settimana',days,'importo',spec->'amount','stato_pagamento','Da pagare');
 -- Use the same guarded transition and appointment audit as an ordinary replan.
 perform set_config('i011.transition',jsonb_build_object('id',p_actor_id,'proposal',p.id,'action','replanned')::text,true);
 update public.calendar_expected_renewals set plan=p.plan||jsonb_build_object('startDate',first_day,'slots',slots),
  version=p.version+1,updated_at=clock_timestamp() where id=p.id returning * into p;
 perform set_config('i011.transition','',true);
 perform set_config('neacea.expected_edit',p.id::text,true);
 for entry in select value from jsonb_array_elements(original) loop
  note:=entry->>'notes';
  raw:=split_part(split_part(note,'[NEACEA-PT-SESSION-V1]',2),'[/NEACEA-PT-SESSION-V1]',1);
  if raw::jsonb is distinct from public.calendar_pt_session(entry) or regexp_count(note,'\[NEACEA-PT-SESSION-V1\]')<>1
   then raise exception 'Collegamento seduta non univoco'; end if;
  note:=replace(note,'[NEACEA-PT-SESSION-V1]'||raw||'[/NEACEA-PT-SESSION-V1]',
   '[NEACEA-PT-SESSION-V1]'||jsonb_set(raw::jsonb,array['participants',cid,'start'],to_jsonb(first_day))::text||'[/NEACEA-PT-SESSION-V1]');
  perform public.calendar_audit_write(p_actor_id,'owner','calendar',rid,'save',
   jsonb_build_object('appointment',entry||jsonb_build_object('notes',note),'expected',entry));
 end loop;
 perform set_config('neacea.expected_edit','',true);
 perform public.calendar_expected_audit(p_actor_id,'edit',p.id,rid);
 result:=public.calendar_expected_renewal(p_actor_id,'confirm',jsonb_build_object('id',p.id,'version',p.version,'mode','booked',
  'clients',jsonb_build_array(jsonb_build_object('id',cid,'expectedUpdatedAt',c->>'updated_at','patch',patch))));
 if result->>'state' is distinct from 'activated' or result->'plan' ? 'pendingReplan' or
  (select count(*) from jsonb_array_elements(original)t join public.appointments a on a.id=t->>'id'
   where a.date::text=t->>'date' and a.start_time=(t->>'start_time')::time and a.operator_id=trainer and a.duration_min=60
    and a.client_ids=p.client_ids and a.status='prenotato' and a.notes not like '%[RINNOVO-%'
    and public.calendar_pt_session(to_jsonb(a))=jsonb_set(public.calendar_pt_session(t),array['participants',cid,'start'],to_jsonb(first_day)))<>n
  or not exists(select from public.clients x where x.id=cid and x.sessions_remaining=n and x.sessions_total=n and x.importo=(spec->>'amount')::numeric
    and x.stato_pagamento='Da pagare' and x.notes=patch->>'notes')
 then raise exception 'Attivazione incompleta, nessuna modifica salvata'; end if;

 return result - 'currentClient' - 'currentBookings';
end $keep$;
revoke all on function public.calendar_renewal_keep_bookings(text,jsonb) from public,anon,authenticated;
grant execute on function public.calendar_renewal_keep_bookings(text,jsonb) to service_role;
-- A completed earlier proposal with a different source is not an open membership.
-- Keep ambiguous links and any unfinished bookings in the count.
create function i011.prior_activated_renewal(previous_id uuid, current_id uuid, person_id text, previous_key text)
returns boolean language sql stable security invoker set search_path='' as $history$
 select exists (
  select from public.calendar_expected_renewals prior join public.calendar_expected_renewals active on active.id=current_id
  where prior.id=previous_id and prior.id<>active.id and prior.state='activated' and prior.client_ids ? person_id
    and active.client_ids=jsonb_build_array(person_id)
    and (prior.plan->>'startDate')::date < (active.plan->>'startDate')::date
    and previous_key<>(active.plan#>>'{clients,0,source,cycleId}')||'|'||(active.plan#>>'{clients,0,source,start}')
    and (select count(*) from jsonb_array_elements(prior.plan->'clients') s
         where s->>'id'=person_id and previous_key=(s#>>'{source,cycleId}')||'|'||(s#>>'{source,start}'))=1
    and not exists(select from public.calendar_expected_renewal_appointments m
      left join public.appointments a on a.id=m.appointment_id where m.proposal_id=prior.id
      and (a.id is null or a.status is null or a.status not in ('fatto','noshow','annullato')))
 )
$history$;
revoke all on function i011.prior_activated_renewal(uuid,uuid,text,text) from public,anon,authenticated,service_role;
-- Replace only the membership predicates in the verified release. Retain all other checks.
do $scope$
declare item record; definition text; revised text; needle text; replacement text;
begin
 for item in select * from (values
  ('i011.storico77(uuid, uuid, text)','bd2a333685e930608d36445b2d8f94a722deb10f0b0de5dca0a63df070179361','z.client_id=persona and z.retired_at is null',' and not i011.prior_activated_renewal(z.proposal_id,n.id,z.client_id,z.source_key)'),
  ('public.calendar_controllo77(uuid, text, integer)','4c5a01736cf81d59fffc0db233ff5b62090f2544c7e2db7d0b4f0c159f12fc95','l.client_id=w.cid and l.retired_at is null',' and not i011.prior_activated_renewal(l.proposal_id,p.id,l.client_id,l.source_key)'),
  ('public.neacea_revoca(text, uuid, integer, text, jsonb)','b84bf734ca6fa9f75d47f420dc3d0dc7eff2afde9adb967a3d7f964e8d0ba8c1','where a.client_id=w.cid and a.retired_at is null',' and not i011.prior_activated_renewal(a.proposal_id,p.id,a.client_id,a.source_key)')
 ) as input(fn,digest,part,extra) loop
  definition:=pg_get_functiondef(item.fn::regprocedure);
  needle:=item.part;
  replacement:=item.part||item.extra;
  if cardinality(string_to_array(definition,needle))<>2 then raise exception 'Controllo inatteso in %',item.fn; end if;
  revised:=replace(definition,needle,replacement);
  if encode(sha256(convert_to(definition,'UTF8')),'hex') is distinct from item.digest
   then raise exception 'Revisione inattesa in %',item.fn; end if;
  execute revised;
  if pg_get_functiondef(item.fn::regprocedure) is distinct from revised then raise exception 'Verifica fallita per %',item.fn; end if;
 end loop;
end $scope$;
commit;
