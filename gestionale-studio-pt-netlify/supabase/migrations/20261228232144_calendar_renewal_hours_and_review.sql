-- Eseguire come singola migrazione transazionale. Nessuna modifica alle pratiche.
set local lock_timeout = '4s';
set local search_path = pg_catalog, public;
lock table public.calendar_expected_renewals, public.calendar_expected_renewal_clients,
  public.calendar_expected_renewal_appointments, i011.r27_watch in share row exclusive mode;


create table i011.pre77 (
  identita text primary key,
  precedente text not null,
  permessi text not null
);
revoke all on i011.pre77 from public, anon, authenticated, service_role;
alter table i011.pre77 enable row level security;

do $base$
declare r record; src text; acl text;
begin
  if to_regnamespace('i011_archivio_80i') is not null then
    raise exception 'Controllare le ricevute del rientro precedente';
  end if;
  for r in select * from (values
    ('public.calendar_expected_client_guard()', '05af47ec15ad3ff4d6d45a8be141cc2033760a14cc7e82343fb257fd36168b9f'),
    ('public.calendar_expected_renewal(text, text, jsonb)', 'd8095a3331363f70c166200901dff936667108177f59eac6a4329fe1bc73bdd5'),
    ('public.calendar_pt_pending_activate(text, text, jsonb)', '35b8c2c56fe0d030a8cee9c5e89b469477633c88d83ab1229db4fe4ebc300309'),
    ('public.calendar_pt_review_confirm(text, jsonb)', '4cba82b7271eb9d86476b1fb66cb2c5b4bfa7863876449b5ce5f0a079407a833'),
    ('public.calendar_pt_schedule_confirm(text, jsonb)', 'e67dd4f046bdf9c2ffdc01b20e7535898fa0f853ee688fae5a6f59e3cda460b5'),
    ('rinnovi_v2.completa(text, uuid, integer, integer, jsonb, boolean)', 'dee42ed3ef594986a5568af4d87dc732b1f89cd4193cb25477ab126f2fa526c7')
  ) as expected(fn, digest) loop
    select pg_get_functiondef(oid),coalesce(proacl::text,'') into strict src,acl
      from pg_proc where oid=r.fn::regprocedure and pg_get_userbyid(proowner)=current_user;
    if encode(sha256(convert_to(src,'UTF8')),'hex') is distinct from r.digest then
      raise exception 'Base 80I diversa per %',r.fn;
    end if;
    insert into i011.pre77 values (r.fn,src,acl);
  end loop;
end $base$;

-- Only the gateway can pass the dedicated, reviewed individual path.
DO $migration$
DECLARE
 f text:=pg_get_functiondef('public.calendar_pt_schedule_confirm(text,jsonb)'::regprocedure);
 a text:=$a$or coalesce((p.plan->>'individual')::boolean,false)$a$;
 b text:=$b$if c->>'sessions_remaining'='0' then$b$;
BEGIN
 if strpos(f,a)=0 or strpos(f,b)=0 then raise exception 'Definizione di partenza diversa'; end if;
 f:=replace(f,a,$a$or (coalesce((p.plan->>'individual')::boolean,false) and
    (p.plan->'individual' is distinct from 'true'::jsonb or p_payload->'individualReview' is distinct from 'true'::jsonb
     or p_payload->'partial' is distinct from 'false'::jsonb or p_payload ? 'clients'
     or (writing and p_payload->'reviewedHours' is distinct from 'true'::jsonb)))$a$);
 execute replace(f,b,$b$if c->>'sessions_remaining'='0' and not coalesce((p.plan->>'individual')::boolean,false) then$b$);
END $migration$;

set local lock_timeout='4s';
create function calendar_pt_checks.validate_choice(v jsonb,c jsonb,live jsonb) returns void language plpgsql set search_path='' as $$
declare h jsonb:=v->'renewalHours'; xs jsonb:=h->'slots'; d date:=(v->>'startDate')::date;
begin
 if v->>'serviceId' is distinct from 'pt11' or v#>'{clients,0,source}' is distinct from public.calendar_pt_current_link(c)
 or v#>>'{clients,0,id}' is distinct from c->>'id' or d is null or d<=(v#>>'{clients,0,source,start}')::date
 or not coalesce(public.calendar_pt_transfer_has_role(c->>'pt_assegnato',array['pt','personal_trainer']),false)
 or jsonb_typeof(xs) is distinct from 'array' or coalesce(h->>'mode','') not in ('custom','keep')
 or coalesce(h->>'frequency','') !~ '^[1-7]$' or jsonb_array_length(xs)>(h->>'frequency')::int
 or (h->>'mode'='keep' and xs<>'[]'::jsonb)
 or (select count(distinct (x->>'day')::int) from jsonb_array_elements(xs) x)<>jsonb_array_length(xs)
 or exists(select from jsonb_array_elements(xs) x where coalesce(x->>'day','') !~ '^[0-6]$'
  or coalesce(x->>'time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  or x is distinct from jsonb_build_object('day',(x->>'day')::int,'time',x->>'time'))
 then raise exception 'Controlla ciclo, giorni, orari e trainer del rinnovo.';end if;
 if h is distinct from jsonb_build_object('mode',h->>'mode','frequency',(h->>'frequency')::int,'slots',xs)
   or (not (v ? 'fixedMinutes') and jsonb_array_length(live) is distinct from (v#>>'{clients,0,sessions}')::int)
 then raise exception 'Le fasce o il numero delle sedute sono cambiati. Rileggi le date.';end if;
 if exists(select from jsonb_array_elements(live) a where (a->>'date')::date not between d and d+730
   or a->>'service_id' is distinct from 'pt11' or a->'client_ids' is distinct from jsonb_build_array(c->>'id')
   or a->>'operator_id' is distinct from c->>'pt_assegnato' or a->>'duration_min' is distinct from '60'
   or public.calendar_rinnovi_fascia(a->>'operator_id',(a->>'date')::date,(a->>'start_time')::time,60) is not true)
 then raise exception 'Verifica disponibilità del trainer, durata e decorrenza delle date già in agenda.';end if;
end$$;
revoke all on function calendar_pt_checks.validate_choice(jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function calendar_pt_checks.validate_choice(jsonb,jsonb,jsonb) to service_role;
CREATE FUNCTION calendar_pt_checks.choice_confirm(p_actor_id text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=''
AS $body$
declare p public.calendar_expected_renewals; c jsonb; spec jsonb; live jsonb; agenda jsonb; next_plan jsonb; msg text; result jsonb; oldrow jsonb; rid uuid:=gen_random_uuid();
 writing boolean:=p_payload->>'apply'='true';
begin
 if current_setting('role',true) is distinct from 'service_role' then raise exception 'Service gateway required';end if;
 if not exists(select from public.operator_effective_roles o, lateral jsonb_array_elements_text(coalesce(to_jsonb(o)->'system_roles','[]')||coalesce(to_jsonb(o)->'legacy_roles','[]')) r
   where o.operator_id=p_actor_id and o.active and lower(r.value) in ('owner','admin','administrator','amministratore','titolare','super_admin','direzione'))
 then raise exception 'Direction only';end if;
 if writing then
  perform set_config('lock_timeout','5s',true);
  lock table public.appointments, public.clients, public.calendar_expected_renewals in share row exclusive mode;
  lock table public.calendar_expected_renewal_appointments,public.calendar_expected_renewal_clients in share row exclusive mode;
 end if;
 select * into strict p from public.calendar_expected_renewals where id=(p_payload->>'id')::uuid;
 spec:=p.plan#>'{clients,0}';
 select to_jsonb(x) into strict c from public.clients x where x.id=spec->>'id';
 next_plan:=p_payload->'target';
 if (c->>'sessions_remaining')::integer not between 0 and (c->>'sessions_total')::integer or c->>'sessions_remaining' is null
 or c->>'sessions_total' is null or (c->>'sessions_total')::integer<1 or (spec->>'amount')::numeric<0 or spec->>'amount' is null
 or p.state<>'pending' or p.version is distinct from (p_payload->>'version')::int or p.plan is distinct from p_payload->'original'
 or p.plan->>'serviceId' is distinct from 'pt11' or p.plan ? 'future' or p.plan ? 'renewalHours'
 or p.client_ids is distinct from jsonb_build_array(c->>'id') or jsonb_array_length(p.plan->'clients')<>1
 or c->'active' is distinct from 'true' or c->>'pt_partner_id' is not null or not (c->'package_types' ? 'PT 1:1')
 or nullif(spec->>'cycleId','') is null or spec->>'cycleId'=spec#>>'{source,cycleId}'
 or (p_payload->>'stamp')::timestamptz is distinct from (c->>'updated_at')::timestamptz
 or encode(sha256(convert_to(c->>'notes','UTF8')),'hex') is distinct from p_payload->>'notesHash'
 or c->'sessions_remaining' is distinct from p_payload->'remaining'
 or next_plan-'renewalHours'-'issue' is distinct from p.plan-'issue' or coalesce(next_plan->>'issue','')<>''
 or (select count(*) from public.calendar_expected_renewal_clients where proposal_id=p.id)<>1
 or not exists(select from public.calendar_expected_renewal_clients l where l.proposal_id=p.id and l.client_id=c->>'id'
  and l.retired_at is null and l.source_key=(spec#>>'{source,cycleId}')||'|'||(spec#>>'{source,start}'))
 then raise exception 'Proposta o ciclo cambiati. Riapri Rinnovi previsti.';end if;
 select jsonb_agg(to_jsonb(a)),jsonb_agg(jsonb_build_array(a.id,a.date,left(a.start_time::text,5),a.duration_min,a.operator_id,a.status) order by a.date)
 into live,agenda from public.appointments a join public.calendar_expected_renewal_appointments m on m.appointment_id=a.id
 where m.proposal_id=p.id and a.status<>'annullato';
 live:=coalesce(live,'[]'); agenda:=coalesce(agenda,'[]');
 if agenda is distinct from p_payload->'agenda' or jsonb_array_length(live)>(spec->>'sessions')::int
 or (spec->>'sessions')::int not between 1 and 200 or spec->>'sessions' is null
 or coalesce(p.plan->>'issue','') not in ('','Quadro pacchetto → Orari abituali: orari assenti o ambigui','Quadro pacchetto → Orari abituali: orari mancanti','Quadro pacchetto → Orari abituali: proposta incompatibile','Quadro pacchetto → Orari abituali: nessuna decorrenza esplicita valida','Quadro pacchetto → Orari abituali: periodi obsoleti','Quadro pacchetto → Orari abituali: orari insufficienti') or p.plan ? 'pendingReplan' or (p.plan->>'startDate')::date < (now() at time zone 'Europe/Rome')::date
 or (not (p.plan ? 'fixedMinutes') and (
  c->>'notes' ~ '\[/?NEACEA-PACKAGE-LEDGER-V1\]' or spec#>>'{source,cycleId}' is distinct from ''
  or (p.plan->>'issue' is not null and p.plan->>'issue' not in ('','Quadro pacchetto → Orari abituali: proposta incompatibile'))
  or c->>'pt_assegnato' is null or p.plan ?| array['choice','overlaps','replacements','deferUntil']
  or coalesce(p.plan->'periods','[]')<>'[]' or jsonb_array_length(live)<>(spec->>'sessions')::int
  or jsonb_array_length(p.plan->'slots') not between 1 and 7 or nullif(p.plan#>>'{slots,0,operatorId}','') is null
  or p.plan#>>'{slots,0,operatorId}'=c->>'pt_assegnato'
  or (next_plan#>>'{renewalHours,mode}'='keep' and
      next_plan#>'{renewalHours,frequency}' is distinct from to_jsonb(jsonb_array_length(p.plan->'slots')))
  or exists(select from jsonb_array_elements(p.plan->'slots') z where z->>'operatorId' is distinct from p.plan#>>'{slots,0,operatorId}' or z->>'duration' is distinct from '60')
  or exists(select from jsonb_array_elements(live) a where not exists(select from jsonb_array_elements(p.plan->'slots') z where (z->>'day')::int=extract(dow from (a->>'date')::date)::int and z->>'time'=left(a->>'start_time',5)))
 ))
 or (p.plan ? 'fixedMinutes' and coalesce(p.plan->>'fixedMinutes','')<>'60')
 or exists(select from public.appointments a where a.status<>'annullato' and strpos(a.notes,'[RINNOVO-PREVISTO '||p.id::text||']')>0 and not exists(select from public.calendar_expected_renewal_appointments m where m.proposal_id=p.id and m.appointment_id=a.id))
 or (select count(distinct t->>'date') from jsonb_array_elements(live) t)<>jsonb_array_length(live)
 or exists(select from jsonb_array_elements(live) t where t->>'status' is distinct from 'prenotato'
  or t->>'duration_min' is distinct from '60' or t->>'operator_id' is distinct from c->>'pt_assegnato'
  or (t->>'date')::date < (now() at time zone 'Europe/Rome')::date
  or public.calendar_expected_link(t,c,public.calendar_pt_session(t)->'participants'->(c->>'id')) is not true
  or (public.calendar_pt_session(t)->'participants')-(c->>'id') is distinct from '{}'::jsonb
  or public.calendar_pt_session(t)->'participants'->(c->>'id')->>'status' is distinct from 'prenotato'
  or strpos(coalesce(t->>'notes',''),'[RINNOVO-PREVISTO '||p.id::text||']')=0)
 then raise exception 'Riserve cambiate o non coerenti. Riapri il Quadro.'; end if;
 if c->'package_types' is distinct from '["PT 1:1"]'::jsonb or coalesce(c->>'stato_abbonamento','') ~* 'ibern|non\s+rinnova|eliminat'
    or exists(select from public.calendar_expected_renewals x where x.id<>p.id and x.state in ('pending','confirmed') and x.client_ids ? (c->>'id'))
 then return jsonb_build_object('blocked','Controlla tipo, stato del pacchetto e altre proposte aperte per lo stesso ciclo.');end if;
 if c->>'sessions_remaining'='0' and (
   (select count(*) from public.appointments t where t.client_ids ? (c->>'id') and t.service_id in ('pt11','pt12')
      and public.calendar_uses_current_session(to_jsonb(t),c))<>(c->>'sessions_total')::int
   or exists(select from public.appointments t where t.client_ids ? (c->>'id') and t.status='prenotato'
      and t.service_id in ('pt11','pt12') and public.calendar_planning_in_current(to_jsonb(t),c)))
 then return jsonb_build_object('blocked','Il saldo e le lezioni del ciclo precedente non coincidono. Verifica le presenze.');end if;
 select 'Trainer non disponibile il '||to_char((x->>'date')::date,'DD/MM/YYYY')||' alle '||left(x->>'start_time',5)||'.' into msg
 from jsonb_array_elements(live) x where public.calendar_rinnovi_fascia(x->>'operator_id',(x->>'date')::date,(x->>'start_time')::time,60) is not true
 order by x->>'date' limit 1;
 if msg is not null then return jsonb_build_object('blocked',msg);end if;
 perform calendar_pt_checks.validate_choice(next_plan,c,live);
 if writing and p_payload->'reviewedHours' is distinct from 'true'::jsonb then raise exception 'Scegli prima gli orari del rinnovo.';end if;
 msg:=calendar_pt_checks.calendar_pt_schedule_guard(p.id);
 if msg is not null then return jsonb_build_object('blocked',msg);end if;
 if writing is not true then return jsonb_build_object('ready',true);end if;
 if next_plan is distinct from p.plan then
  if p_payload->'accepted' is distinct from 'true'::jsonb then raise exception 'Esamina prima il confronto orari';end if;
  update public.calendar_expected_renewals set plan=next_plan where id=p.id;
  perform public.calendar_expected_audit(p_actor_id,'edit',p.id,gen_random_uuid());
 end if;

 perform set_config('i011.transition',jsonb_build_object('id',p_actor_id,'proposal',p.id,'action','confirm')::text,true);
 update public.calendar_expected_renewals set state='confirmed' where id=p.id;
 perform set_config('i011.transition','',true);
 for oldrow in select value from jsonb_array_elements(live) loop
  perform public.calendar_audit_write(p_actor_id,'owner','calendar',rid,'save',jsonb_build_object('appointment',oldrow,'expected',oldrow));
 end loop;
 perform public.calendar_expected_audit(p_actor_id,'confirm',p.id,rid);
 update public.calendar_expected_renewals set version=version+1,updated_at=clock_timestamp() where id=p.id returning to_jsonb(calendar_expected_renewals) into result;
 insert into calendar_pt_checks.riserve_approvate(proposta,versione,piano,sedute,operatore) values(p.id,(result->>'version')::int,next_plan,agenda,p_actor_id);
 if p_payload ? 'clients' then
  if p.plan ? 'deferUntil' or coalesce((p.plan->>'individual')::boolean,false) or jsonb_array_length(live)<>(spec->>'sessions')::int then raise exception 'Verifica separata richiesta';end if;
  return public.calendar_expected_renewal(p_actor_id,'activate',jsonb_build_object('id',p.id,'version',result->'version','mode','ordinary','clients',p_payload->'clients'));
 end if;
 return jsonb_build_object('id',p.id,'version',result->'version','state',result->>'state');
end $body$;
revoke all on function calendar_pt_checks.choice_confirm(text,jsonb) from public,anon,authenticated;
grant execute on function calendar_pt_checks.choice_confirm(text,jsonb) to service_role;
create or replace function public.calendar_pt_review_confirm(p_actor_id text,p_payload jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare shared_now jsonb;
begin
 if current_setting('role',true) is distinct from 'service_role' then raise exception 'Server richiesto';end if;
 perform public.calendar_audit_read(p_actor_id,'{}');
 perform set_config('lock_timeout','5s',true);
 lock table public.appointments, public.clients,public.calendar_expected_renewals,public.calendar_expected_renewal_appointments in share row exclusive mode;
 select coalesce(jsonb_agg(jsonb_build_array(a.date,a.id,b.id,b.start_time,b.duration_min) order by a.date,b.id),'[]') into shared_now
 from public.calendar_expected_renewal_appointments m join public.appointments a on m.appointment_id=a.id
 join public.appointments b on a.id<>b.id and b.date=a.date and b.operator_id=a.operator_id
 where m.proposal_id=(p_payload->>'id')::uuid and a.status='prenotato' and b.status<>'annullato' and b.service_id='pt11'
 and b.start_time<a.start_time+a.duration_min*interval '1 minute' and a.start_time<b.start_time+b.duration_min*interval '1 minute';
 if shared_now is distinct from p_payload->'shared' or (shared_now<>'[]' and p_payload->>'apply'='true' and p_payload->'acceptShared' is distinct from 'true'::jsonb)
 then raise exception 'Impegni del trainer variati. Rileggi le date e conferma la scelta.';end if;
 if p_payload->'useChoice'='true'::jsonb then return calendar_pt_checks.choice_confirm(p_actor_id,p_payload);end if;
 if p_payload->'partial'='true'::jsonb then return public.calendar_pt_pending_confirm(p_actor_id,p_payload);end if;
 return public.calendar_pt_schedule_confirm(p_actor_id,p_payload);
end$$;
CREATE OR REPLACE FUNCTION calendar_pt_checks.choice_activation_guard(proposal uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.calendar_expected_renewals; d date; c jsonb;
begin
 if current_setting('role',true) is distinct from 'service_role' then raise exception 'Service gateway required';end if;
 select * into strict p from public.calendar_expected_renewals where id=proposal and state='confirmed' and plan->>'serviceId'='pt11';
 c:=p.plan#>'{clients,0}';
 if exists(select from i011.r27_watch w where w.cid=c->>'id' and
   (w.pid is distinct from p.id or w.decision is distinct from 'keep' or
    (not (p.plan ? 'pendingReplan') and i011.r27_check(w) is distinct from 'covered')))
 then return 'Controlla la convalida delle date protette nel Quadro.';end if;
 select min(a.date) into d from public.calendar_expected_renewal_appointments m join public.appointments a on a.id=m.appointment_id
 where m.proposal_id=p.id and a.status<>'annullato' and (
      exists(select from i011.closed_day where day=a.date) or
      exists(select from i011.closed_interval where day=a.date and (trainer is null or trainer=a.operator_id)
       and lo<extract(epoch from a.start_time)/60+a.duration_min and hi>extract(epoch from a.start_time)/60)
      or not exists(select from public.operator_effective_roles o where o.active and o.operator_id=a.operator_id
        and exists(select from jsonb_array_elements_text(coalesce(o.system_roles,'[]')||coalesce(o.legacy_roles,'[]')) rr(role_name)
        where lower(rr.role_name) in ('pt','personal_trainer'))));
 if d is not null then return 'Chiusura o trainer non disponibile il '||to_char(d,'DD/MM/YYYY');end if;
   -- Peak load including buffer, with two distinct individual lessons allowed for a trainer.
   if exists(
    with targets as (select t.*,t.date+t.start_time lo,t.date+t.start_time+t.duration_min*interval '1 minute' finish,
     t.date+t.start_time+(t.duration_min+coalesce(t.buffer_min,0))*interval '1 minute' hi
     from public.appointments t join public.calendar_expected_renewal_appointments m on m.appointment_id=t.id where m.proposal_id=p.id and t.status='prenotato'),
    busy_slots as (select u.id target,b.id bid,case when public.calendar_rinnovi_deroga(to_jsonb(u),to_jsonb(b)) then '[]'::jsonb else b.client_ids end client_ids,b.service_id,b.operator_id=u.operator_id same_pt,
     b.date+b.start_time lo,b.date+b.start_time+(b.duration_min+coalesce(b.buffer_min,0))*interval '1 minute' hi,
     b.date+b.start_time<u.finish and u.lo<b.date+b.start_time+b.duration_min*interval '1 minute' direct
     from targets u join public.appointments b on b.date=u.date and b.id<>u.id and b.status<>'annullato'
     and b.date+b.start_time<u.hi and u.lo<b.date+b.start_time+(b.duration_min+coalesce(b.buffer_min,0))*interval '1 minute'
     where b.operator_id=u.operator_id or b.client_ids ? (c->>'id') or b.service_id in ('pt11','pt12','circuit') or b.service_id='blocco' and b.operator_id is null),
    moments as (select target,lo from busy_slots union select id,lo from targets)
    select from moments v join targets u on u.id=v.target and v.lo>=u.lo and v.lo<u.hi
     join busy_slots b on b.target=v.target and b.lo<=v.lo and b.hi>v.lo group by v.target,v.lo
     having bool_or(b.client_ids ? (c->>'id') or b.service_id='blocco' or b.same_pt and (b.service_id<>'pt11' or not b.direct))
      or count(*) filter(where b.same_pt)>1 or sum(case b.service_id when 'pt11' then 1 when 'pt12' then 2 when 'circuit' then jsonb_array_length(b.client_ids) else 0 end)>5
   ) then return 'Conflitto di agenda o capienza. Controlla le fasce e le pause.';end if;

 return null;
end $function$
;
revoke all on function calendar_pt_checks.choice_activation_guard(uuid) from public,anon,authenticated;
grant execute on function calendar_pt_checks.choice_activation_guard(uuid) to service_role;
-- Only an approved, unchanged snapshot can take the independent-hours path.
create function calendar_pt_checks.confirmed_choice(pid uuid,rev int,v jsonb,c jsonb,live jsonb)
returns void language plpgsql set search_path='' as $$
begin
 if not exists(select from calendar_pt_checks.riserve_approvate r where r.proposta=pid and r.versione=rev and r.piano=v
  and coalesce((select i.finali from calendar_pt_checks.integrazioni i where i.proposta=pid and i.istante>=r.istante and i.finali @> r.sedute order by i.versione desc limit 1),r.sedute)=
    (select coalesce(jsonb_agg(jsonb_build_array(a->>'id',a->>'date',left(a->>'start_time',5),(a->>'duration_min')::int,a->>'operator_id',a->>'status') order by a->>'date'),'[]') from jsonb_array_elements(live) a))
 then raise exception 'Le date sono cambiate. Verifica le riserve prima di attivare.';end if;
 perform calendar_pt_checks.validate_choice(v,c,live);
 if calendar_pt_checks.choice_activation_guard(pid) is not null then raise exception 'Controlla i conflitti in agenda.';end if;
end$$;
revoke all on function calendar_pt_checks.confirmed_choice(uuid,int,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function calendar_pt_checks.confirmed_choice(uuid,int,jsonb,jsonb,jsonb) to service_role;
create function calendar_pt_checks.same_patterns(c jsonb,patch jsonb,v jsonb)
returns boolean language plpgsql set search_path='' as $$
declare raw text:=split_part(split_part(c->>'notes','[NEACEA-SCHEDULE-V1]',2),'[/NEACEA-SCHEDULE-V1]',1);
next_raw text:=split_part(split_part(patch->>'notes','[NEACEA-SCHEDULE-V1]',2),'[/NEACEA-SCHEDULE-V1]',1);
begin
 if raw='' then return next_raw='';end if;
 return next_raw::jsonb=jsonb_set(raw::jsonb,'{cycle}',jsonb_build_object('cycleId',v#>>'{clients,0,cycleId}','start',v->>'startDate'));
end$$;
revoke all on function calendar_pt_checks.same_patterns(jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function calendar_pt_checks.same_patterns(jsonb,jsonb,jsonb) to service_role;
do $$
declare f text; obj regprocedure; a text:='perform public.lab_check_plan(p.plan,live);';
b text:=$a$public.lab_package_slots(c||patch,(p.plan->>'startDate')::date) is distinct from
     (select jsonb_agg(x-'operatorId' order by x->>'day') from jsonb_array_elements(p.plan->'slots') x where p.plan->>'choice' is null or p.plan->'choice' @> jsonb_build_array(x->'day'))$a$;
begin
 foreach obj in array array['public.calendar_expected_renewal(text,text,jsonb)'::regprocedure,'public.calendar_pt_pending_activate(text,text,jsonb)'::regprocedure] loop
 f:=pg_get_functiondef(obj);
 if strpos(f,a)=0 or strpos(f,b)=0 then raise exception 'Base di attivazione non riconosciuta %',obj;end if;
 f:=replace(f,a,$a$if p.plan ? 'renewalHours' then perform calendar_pt_checks.confirmed_choice(p.id,p.version,p.plan,c,live);else $a$||a||'end if;');
 execute replace(f,b,$a$case when p.plan ? 'renewalHours' then calendar_pt_checks.same_patterns(c,patch,p.plan) is not true else $a$||b||' end');
 end loop;
end$$;

CREATE OR REPLACE FUNCTION rinnovi_v2.completa(actor text, pid uuid, versione integer, conteggio integer, schema_visto jsonb, lettura boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare variazioni jsonb:='[]'; nuovo jsonb; schema_base jsonb; successivo jsonb; modello jsonb; schema_letto jsonb; previsto int; p public.calendar_expected_renewals; c jsonb; spec jsonb; totale int; prima jsonb; dopo jsonb; x jsonb; d date; tm time; tr text; esito jsonb; id_seduta text; metadati jsonb; blocchi jsonb:='[]'; gia int; k int:=0;
begin
 lock table public.appointments, public.clients,public.calendar_expected_renewals,public.calendar_expected_renewal_appointments in share row exclusive mode;
 lock table i011.closed_day,i011.closed_interval,public.operator_availability in share mode;
 select * into strict p from public.calendar_expected_renewals where id=pid for update;
 spec:=p.plan#>'{clients,0}';totale:=(spec->>'sessions')::int;
 select to_jsonb(t) into strict c from public.clients t where t.id=spec->>'id';
 if p.version is distinct from versione or p.state<>'confirmed' or p.plan->>'serviceId'<>'pt11' or (not p.plan ? 'renewalHours' and (p.plan ? 'choice' or coalesce((p.plan->>'individual')::boolean,false)))
 or p.client_ids is distinct from jsonb_build_array(spec->>'id') or totale not between 1 and 200
 or p.plan->>'fixedMinutes' is distinct from '60' or c->'active' is distinct from 'true'::jsonb or c->>'pt_partner_id' is not null
 or spec->'source' is distinct from public.calendar_pt_current_link(c) or exists(select from i011.r27_watch where cid=c->>'id')
 or exists(select from i011.removed r where r.proposal_id=pid)
 then raise exception 'Riapri il Quadro e controlla ciclo e orari prima di aggiungere date.';end if;
 select coalesce(jsonb_agg(jsonb_build_array(a.id,a.date,left(a.start_time::text,5),a.duration_min,a.operator_id,a.status) order by a.date),'[]')
 into prima from public.appointments a join public.calendar_expected_renewal_appointments m on m.appointment_id=a.id where m.proposal_id=pid and a.status<>'annullato';
 gia:=jsonb_array_length(prima);
 if gia is distinct from conteggio or gia>=totale or not exists(select from calendar_pt_checks.riserve_approvate r where r.proposta=pid and r.versione=p.version and r.piano=p.plan
 and (r.sedute=prima or exists(select from calendar_pt_checks.integrazioni i where i.proposta=pid and i.istante>=r.istante and i.versione=gia and i.finali=prima)))
 then raise exception 'Riserve cambiate. Rileggi le date confermate.';end if;
 if p.plan ? 'renewalHours' then
  previsto:=(p.plan#>>'{renewalHours,frequency}')::int;
  perform calendar_pt_checks.confirmed_choice(pid,p.version,p.plan,c,coalesce((select jsonb_agg(to_jsonb(t)) from public.appointments t join public.calendar_expected_renewal_appointments m on t.id=m.appointment_id where m.proposal_id=pid and t.status<>'annullato'),'[]'));
  nuovo:=p.plan;
  if not lettura and jsonb_typeof(schema_visto)='object' then
   -- Append only to an incomplete, previously confirmed choice. Never change the package.
   if current_setting('role',true) is distinct from 'service_role'
    or schema_visto->>'trainer' is distinct from c->>'pt_assegnato'
    or jsonb_typeof(schema_visto->'appendSlots') is distinct from 'array'
    or jsonb_array_length(p.plan#>'{renewalHours,slots}')>=previsto
    or jsonb_array_length(schema_visto->'appendSlots') is distinct from previsto
    or not (schema_visto->'appendSlots' @> (p.plan#>'{renewalHours,slots}'))
    then raise exception 'Riapri il rinnovo e aggiungi solo le fasce mancanti per il trainer assegnato.';end if;
   nuovo:=jsonb_set(p.plan,'{renewalHours}',jsonb_build_object('mode','custom','frequency',previsto,'slots',schema_visto->'appendSlots'));
   perform calendar_pt_checks.validate_choice(nuovo,c,'[]');
   if exists(select from jsonb_array_elements(schema_visto->'appendSlots') z where jsonb_typeof(z->'time') is distinct from 'string')
    then raise exception 'Verifica gli orari inseriti.';end if;
   select jsonb_agg(z||jsonb_build_object('duration',60,'operatorId',schema_visto->>'trainer') order by z->>'day')
    into schema_visto from jsonb_array_elements(schema_visto->'appendSlots') z;
  end if;
  select jsonb_agg(z||jsonb_build_object('duration',60,'operatorId',c->>'pt_assegnato') order by z->>'day') into schema_letto
    from jsonb_array_elements(nuovo#>'{renewalHours,slots}') z;
  if previsto not between 1 and 7 or jsonb_array_length(schema_letto) is distinct from previsto
    then raise exception 'In Rinnovi previsti, apri il rinnovo confermato e scegli «Completa le fasce». Servono % orari.',previsto;end if;
  schema_base:=schema_letto;
 else
 select jsonb_agg(z||jsonb_build_object('operatorId',c->>'pt_assegnato') order by z->>'day') into schema_letto
 from jsonb_array_elements(public.lab_package_slots(c,(p.plan->>'startDate')::date)) z;
 previsto:=coalesce((p.plan->>'freq')::int,jsonb_array_length(p.plan->'slots'));
 if previsto not between 1 and 7 or schema_letto is null or jsonb_array_length(schema_letto)<>previsto
 or (gia>0 and schema_letto is distinct from p.plan->'slots') or (select count(distinct z->>'day') from jsonb_array_elements(schema_letto) z)<>previsto
 then raise exception 'Completa gli orari abituali nel Quadro pacchetto. Servono % fasce settimanali. Poi riapri il rinnovo.',previsto;end if;
 schema_base:=schema_letto;
 modello:=substring(c->>'notes' from '\[NEACEA-SCHEDULE-V1\]([\s\S]*?)\[/NEACEA-SCHEDULE-V1\]')::jsonb;
 if modello->'cycle' is distinct from spec->'source' then raise exception 'Orari di un altro ciclo';end if;
 for x in select value from jsonb_array_elements(modello->'patterns') where value->>'from'>p.plan->>'startDate' order by value->>'from' loop
  select jsonb_agg(z||jsonb_build_object('operatorId',c->>'pt_assegnato') order by z->>'day') into successivo
  from jsonb_array_elements(public.lab_package_slots(c,(x->>'from')::date)) z;
  if jsonb_array_length(successivo) is distinct from previsto or (select count(distinct z->>'day') from jsonb_array_elements(successivo) z)<>previsto then raise exception 'Controlla la frequenza e gli orari successivi';end if;
  variazioni:=variazioni||jsonb_build_array(jsonb_build_object('from',x->>'from','slots',successivo));
  schema_letto:=schema_letto||(select jsonb_agg(y||jsonb_build_object('from',x->>'from')) from jsonb_array_elements(successivo) y);
 end loop;
 nuovo:=p.plan||jsonb_build_object('slots',schema_base,'periods',variazioni);
 perform public.lab_check_plan(nuovo,coalesce((select jsonb_agg(to_jsonb(t)) from public.appointments t join public.calendar_expected_renewal_appointments m on t.id=m.appointment_id where m.proposal_id=p.id and t.status<>'annullato'),'[]'));
 end if;
 if lettura then return jsonb_build_object('schema',schema_letto);end if;
 if schema_visto is distinct from schema_letto then raise exception 'Orari cambiati. Rileggi prima di riservare.';end if;
 if nuovo is distinct from p.plan then
  update public.calendar_expected_renewals set plan=nuovo,version=version+1,updated_at=clock_timestamp()
  where id=pid returning * into p;
  perform public.calendar_expected_audit(actor,'edit',pid,gen_random_uuid());
  update calendar_pt_checks.riserve_approvate set piano=p.plan,versione=p.version where proposta=pid;
 end if;
 metadati:=jsonb_build_object(c->>'id',jsonb_build_object('cycleId',spec->>'cycleId','start',p.plan->>'startDate','status','prenotato'));
 for d,x in select g::date,j from generate_series((p.plan->>'startDate')::date::timestamp,(p.plan->>'startDate')::date+730,interval '1 day') g join lateral jsonb_array_elements(coalesce((select e->'slots' from jsonb_array_elements(variazioni) e where (e->>'from')::date<=g::date order by e->>'from' desc limit 1),schema_base)) j on (j->>'day')::int=extract(dow from g)::int order by g,j->>'time' limit totale loop
  tm:=(x->>'time')::time;tr:=x->>'operatorId';
  if exists(select from jsonb_array_elements(prima) r where r->>1=d::text) then continue;end if;
  if gia+k>=totale then exit;end if;
  if d+tm<=(clock_timestamp() at time zone 'Europe/Rome') or tr is distinct from c->>'pt_assegnato' or x->>'duration'<>'60'
   or not public.calendar_pt_transfer_has_role(tr,array['pt','personal_trainer'])
   or not exists(select from public.operator_availability av cross join lateral jsonb_array_elements_text(av.slots) v where av.operator_id=tr and av.day_key=(array['sun','mon','tue','wed','thu','fri','sat'])[extract(dow from d)::int+1]
     and split_part(v,'-',1)::time<=tm and split_part(v,'-',2)::time>=tm+interval '60 minutes')
   or (case when p.plan ? 'renewalHours' then public.calendar_rinnovi_fascia(tr,d,tm,60) is not true else not exists(select from jsonb_array_elements(public.lab_package_slots(c,d)) z where z=x-'operatorId') end)
   or exists(select from i011.closed_day where day=d) or exists(select from i011.closed_interval where day=d and (trainer is null or trainer=tr) and lo<extract(epoch from tm)/60+60 and hi>extract(epoch from tm)/60)
   or exists(select from public.appointments t where t.status<>'annullato' and t.date=d and (t.client_ids ? (c->>'id') or ((t.operator_id=tr or t.service_id='blocco' and t.operator_id is null) and t.start_time<tm+interval '60 minutes' and tm<t.start_time+(t.duration_min+coalesce(t.buffer_min,0))*interval '1 minute')))
  then blocchi:=blocchi||jsonb_build_array(d);continue;end if;
  id_seduta:='expected_'||replace(gen_random_uuid()::text,'-','');
  insert into public.calendar_expected_renewal_appointments(appointment_id,proposal_id) values(id_seduta,pid);
  esito:=public.calendar_audit_write(actor,'owner','calendar',gen_random_uuid(),'save',jsonb_build_object('appointment',jsonb_build_object(
   'id',id_seduta,'date',d,'start_time',tm,'operator_id',tr,'service_id','pt11','status','prenotato','duration_min',60,'buffer_min',0,'client_ids',p.client_ids,
   'notes','[NEACEA-PT-SESSION-V1]'||jsonb_build_object('version',1,'rateCents',1000,'participants',metadati)::text||'[/NEACEA-PT-SESSION-V1]')));
  if esito#>>'{appointment,id}' is distinct from id_seduta or coalesce(jsonb_array_length(esito->'warnings'),0)>0 then raise exception 'Controlla capienza e sovrapposizioni in agenda';end if;
  k:=k+1;
 end loop;
 select coalesce(jsonb_agg(jsonb_build_array(a.id,a.date,left(a.start_time::text,5),a.duration_min,a.operator_id,a.status) order by a.date),'[]')
 into dopo from public.appointments a join public.calendar_expected_renewal_appointments m on m.appointment_id=a.id where m.proposal_id=pid and a.status<>'annullato';
 if jsonb_array_length(dopo)<>gia+k or not dopo @> prima then raise exception 'Calendario variato, riapri la proposta.';end if;
 if k>0 then insert into calendar_pt_checks.integrazioni values(pid,gia+k,prima,dopo,actor,clock_timestamp());end if;
 return jsonb_build_object('version',p.version,'booked',gia+k,'unavailable',blocchi,'added',k);
end$function$
;
-- Recheck saved changes against the last approved proposal inside the edit transaction.
-- No direct UPDATE grant on the original evidence table.
create function calendar_pt_checks.recheck_edit(pid uuid, actor text, released jsonb, deferred boolean)
returns void language plpgsql security definer set search_path='' as $$
declare
 p public.calendar_expected_renewals; r calendar_pt_checks.riserve_approvate;
 c jsonb; x jsonb; prev jsonb; live jsonb; agenda jsonb; expected jsonb; spec jsonb;
 d date; n int; moved boolean;
begin
 if current_setting('role',true) is distinct from 'service_role' or not exists(
  select from public.operator_effective_roles o, lateral jsonb_array_elements_text(coalesce(to_jsonb(o)->'system_roles','[]')||coalesce(to_jsonb(o)->'legacy_roles','[]')) rr
  where o.operator_id=actor and o.active and lower(rr.value) in ('owner','admin','administrator','amministratore','titolare','super_admin','direzione'))
 then raise exception 'Direzione richiesta';end if;
 select * into strict p from public.calendar_expected_renewals where id=pid for update;
 select * into strict r from calendar_pt_checks.riserve_approvate where proposta=pid for update;
 select coalesce((select i.finali from calendar_pt_checks.integrazioni i where i.proposta=pid and i.istante>=r.istante and i.finali @> r.sedute order by i.versione desc limit 1),r.sedute) into prev;
 spec:=p.plan#>'{clients,0}';d:=(p.plan->>'startDate')::date;n:=(spec->>'sessions')::int;
 select to_jsonb(t) into strict c from public.clients t where t.id=spec->>'id';
 moved:=d<>(r.piano->>'startDate')::date;
 expected:=jsonb_set(jsonb_set(r.piano,'{clients,0,sessions}',spec->'sessions'),'{clients,0,amount}',spec->'amount');
 if moved then expected:=expected||jsonb_build_object('startDate',d,'manualStart',true);end if;
 if deferred then expected:=expected||jsonb_build_object('deferUntil',d);end if;
 if p.state is distinct from 'confirmed' or p.version<>r.versione+1 or p.plan is distinct from expected
 or p.client_ids is distinct from jsonb_build_array(c->>'id') or jsonb_array_length(p.plan->'clients')<>1
 or c->'active' is distinct from 'true' or c->>'pt_partner_id' is not null or c->'package_types' is distinct from '["PT 1:1"]'
 or coalesce(c->>'stato_abbonamento','') ~* 'ibern|non\s+rinnova|eliminat'
 or p.plan->>'serviceId' is distinct from 'pt11' or p.plan ? 'future' or coalesce(p.plan->>'issue','')<>''
 or n not between 1 and 100 or jsonb_typeof(spec->'sessions') is distinct from 'number'
 or jsonb_typeof(spec->'amount') is distinct from 'number' or (spec->>'amount')::numeric<0
 or round((spec->>'amount')::numeric,2)<>(spec->>'amount')::numeric
 or d is null or d<(r.piano->>'startDate')::date or (moved and (p.plan->'clients' is distinct from r.piano->'clients' or not deferred))
 or (deferred and (not moved or p.plan->'individual'='true'::jsonb))
 or not exists(select from public.calendar_expected_renewal_clients l where l.proposal_id=pid and l.client_id=c->>'id' and l.retired_at is null and l.source_key=(spec#>>'{source,cycleId}')||'|'||(spec#>>'{source,start}'))
 then raise exception 'Piano diverso dalla scelta confermata. Riapri il rinnovo e verifica i dati.';end if;
 select coalesce(jsonb_agg(to_jsonb(a)),'[]'),coalesce(jsonb_agg(jsonb_build_array(a.id,a.date,left(a.start_time::text,5),a.duration_min,a.operator_id,a.status) order by a.date),'[]')
 into live,agenda from public.appointments a join public.calendar_expected_renewal_appointments m on m.appointment_id=a.id
 where m.proposal_id=pid and a.status<>'annullato';
 if jsonb_array_length(agenda)>n or jsonb_array_length(agenda)<>least(n,jsonb_array_length(prev)) and jsonb_array_length(agenda)<>n
 or (select count(distinct t->>1) from jsonb_array_elements(agenda) t)<>jsonb_array_length(agenda)
 or jsonb_typeof(released) is distinct from 'array'
 or (select count(distinct item) from jsonb_array_elements_text(released) item)<>jsonb_array_length(released)
 or exists(select from jsonb_array_elements_text(released) item where not exists(select from jsonb_array_elements(prev) a where a->>0=item))
 or jsonb_array_length(released)<>greatest(0,jsonb_array_length(prev)-n)
 or exists(select from jsonb_array_elements(prev) a where
   case when released ? (a->>0) then exists(select from jsonb_array_elements(agenda) b where b->>0=a->>0)
   when (a->>1)::date>=d then not exists(select from jsonb_array_elements(agenda) b where b=a)
   else not exists(select from jsonb_array_elements(agenda) b where b->>0=a->>0) end)
 or exists(select from public.appointments a where a.status<>'annullato' and strpos(a.notes,'[RINNOVO-PREVISTO '||pid::text||']')>0 and not exists(select from jsonb_array_elements(agenda) b where b->>0=a.id))
 then raise exception 'Date o identità variate. Verifica le riserve da conservare.';end if;
 for x in select value from jsonb_array_elements(live) loop
  if x->>'status' is distinct from 'prenotato' or (x->>'date')::date+(x->>'start_time')::time<=clock_timestamp() at time zone 'Europe/Rome'
  or extract(second from (x->>'start_time')::time)<>0
  or public.calendar_expected_link(x,c,public.calendar_pt_session(x)->'participants'->(c->>'id')) is not true
  or (public.calendar_pt_session(x)->'participants')-(c->>'id') is distinct from '{}'::jsonb
  or public.calendar_pt_session(x)->'participants'->(c->>'id')->>'cycleId' is distinct from spec->>'cycleId'
  or public.calendar_pt_session(x)->'participants'->(c->>'id')->>'start' is distinct from d::text
  or public.calendar_pt_session(x)->'participants'->(c->>'id')->>'status' is distinct from 'prenotato'
  or strpos(coalesce(x->>'notes',''),'[RINNOVO-PREVISTO '||pid::text||']')=0
  then raise exception 'Controlla titolare, ciclo e prenotazioni. Nessuna modifica salvata.';end if;
  if p.plan#>>'{renewalHours,mode}'='custom' and not exists(select from jsonb_array_elements(prev) a where a->>0=x->>'id' and (a->>1)::date>=d)
   and (exists(select from jsonb_array_elements(prev) oldslot where (oldslot->>1)::date>=d and (oldslot->>1)::date>=(x->>'date')::date)
    or jsonb_array_length(p.plan#>'{renewalHours,slots}')<>(p.plan#>>'{renewalHours,frequency}')::int
    or not exists(select from jsonb_array_elements(p.plan#>'{renewalHours,slots}') z where (z->>'day')::int=extract(dow from (x->>'date')::date)::int and (z->>'time')::time=(x->>'start_time')::time))
   then raise exception 'La nuova seduta non rispetta gli orari scelti. Controlla le fasce.';end if;
 end loop;
 perform calendar_pt_checks.validate_choice(p.plan,c,live);
 if calendar_pt_checks.choice_activation_guard(pid) is not null then raise exception 'Conflitto. Controlla le date in agenda.';end if;
 update calendar_pt_checks.riserve_approvate set versione=p.version,piano=p.plan,sedute=agenda,operatore=actor,istante=clock_timestamp()
 where proposta=pid and versione=r.versione;
 if not found then raise exception 'Riapri il rinnovo aggiornato.';end if;
 perform calendar_pt_checks.confirmed_choice(pid,p.version,p.plan,c,live);
end$$;
revoke all on function calendar_pt_checks.recheck_edit(uuid,text,jsonb,boolean) from public,anon,authenticated;
grant execute on function calendar_pt_checks.recheck_edit(uuid,text,jsonb,boolean) to service_role;
do $patch$
declare f text:=pg_get_functiondef('public.calendar_expected_renewal(text,text,jsonb)'::regprocedure);
 a text:=$a$ if p_action in ('create','edit','restore') and not$a$;
 b text:=$b$ if p_action='confirm' and p_payload->>'mode' in ('booked','reviewed') then$b$;
begin
 if strpos(f,a)=0 or strpos(f,b)=0 or strpos(f,'recheck_edit')>0 then raise exception 'Base di modifica non riconosciuta';end if;
 f:=replace(f,a,$a$ if p_action='edit' and p.state='confirmed' and p.plan ? 'renewalHours' then
  lock table public.calendar_expected_renewal_appointments,public.calendar_expected_renewal_clients in share row exclusive mode;
  select to_jsonb(t) into strict c from public.clients t where t.id=p.client_ids->>0;
  select coalesce(jsonb_agg(to_jsonb(t)),'[]') into live from public.appointments t join public.calendar_expected_renewal_appointments m on t.id=m.appointment_id where m.proposal_id=p.id and t.status<>'annullato';
  perform calendar_pt_checks.confirmed_choice(p.id,p.version,p.plan,c,live);
  if p.plan#>>'{renewalHours,mode}' is distinct from 'custom' and (p_payload->'keepDates') is distinct from 'true'::jsonb then
   perform public.lab_check_plan(p_payload->'plan',p_payload->'appointments');
  end if;
 elsif p_action in ('create','edit','restore') and not$a$);
 execute replace(f,b,$b$ if p_action='edit' and p.state='confirmed' and p.plan ? 'renewalHours' then
  perform calendar_pt_checks.recheck_edit(p.id,p_actor_id,coalesce(p_payload->'release','[]'),coalesce((p_payload->>'defer')::boolean,false));
 end if;
$b$||b);
end$patch$;

create table i011.revoca_eventi(
 operazione uuid not null, fase text not null check(fase in ('decisione','convalida')),
 proposta uuid not null, versione integer not null, operatore text not null,
 istante timestamptz not null default clock_timestamp(), impronta bytea not null,
 lezioni int not null check(lezioni=77), prima text not null, esito text not null,
 primary key(operazione,fase)
);
revoke all on i011.revoca_eventi from public,anon,authenticated,service_role;
alter table i011.revoca_eventi enable row level security;
-- Una vecchia posizione può essere considerata chiusa soltanto per l'aderente ritirato.
create function i011.storico77(nuovo uuid, precedente uuid, persona text) returns bytea
language sql stable set search_path='' as $f$
 select sha256(convert_to(jsonb_build_array(to_jsonb(x),to_jsonb(l))::text,'UTF8'))
 from public.calendar_expected_renewals x join public.calendar_expected_renewal_clients l on l.proposal_id=x.id
 join public.calendar_expected_renewals n on n.id=nuovo
 where x.id=precedente and x.id<>n.id and l.client_id=persona and l.retired_at<=now()
 and x.state='confirmed' and x.plan->>'serviceId'='pt12' and x.client_ids ? persona and jsonb_array_length(x.client_ids)=2
 and jsonb_array_length(x.plan->'clients')=2
 and (select count(*) from public.calendar_expected_renewal_clients z where z.proposal_id=x.id and z.client_id=persona)=1
 and not exists(select from public.calendar_expected_renewal_clients z where z.proposal_id<>n.id and z.client_id=persona and z.retired_at is null)
 and x.client_ids->>0 <> x.client_ids->>1
 and n.state in ('confirmed','activated') and n.plan->>'serviceId'='pt11' and n.plan->'individual'='true'::jsonb
 and n.client_ids=jsonb_build_array(persona) and n.plan#>'{clients,0,sessions}'='77'::jsonb
 and l.source_key=(n.plan#>>'{clients,0,source,cycleId}')||'|'||(n.plan#>>'{clients,0,source,start}')
 and (select count(*) from jsonb_array_elements(x.plan->'clients') s where s->>'id'=persona)=1
 and exists(select from jsonb_array_elements(x.plan->'clients') s where s->>'id'=persona and s->'source'=n.plan#>'{clients,0,source}')
 and not exists(select from public.calendar_expected_renewal_appointments m left join public.appointments a on m.appointment_id=a.id
   where m.proposal_id=x.id and (a.id is null or (a.status is distinct from 'annullato' and (a.client_ids ? persona or public.calendar_pt_session(to_jsonb(a))->'participants' ? persona))))
 and not exists(select from public.appointments a where (a.client_ids ? persona or public.calendar_pt_session(to_jsonb(a))->'participants' ? persona) and a.status is distinct from 'annullato' and position(x.id::text in a.notes)>0)
 and not exists(select from public.calendar_expected_renewals y where y.id not in (x.id,n.id) and y.client_ids ? persona and y.state in ('pending','confirmed'))
$f$;
revoke all on function i011.storico77(uuid,uuid,text) from public,anon,authenticated,service_role;
alter table i011.revoca_eventi add column storico bytea;
create function public.calendar_ritiro_convalidato(nuovo uuid, precedente uuid, persona text, attore text, rev int) returns boolean
language sql stable security definer set search_path='' as $f$
 select exists(select from i011.revoca_eventi e join i011.r27_watch w on w.pid=e.proposta
 where w.cid=persona and w.decision='keep' and w.outcome='covered' and e.proposta=nuovo and e.operatore=attore and e.versione=rev
 and e.fase='convalida' and e.esito='covered' and e.storico=i011.storico77(nuovo,precedente,persona))
$f$;
revoke all on function public.calendar_ritiro_convalidato(uuid,uuid,text,text,int) from public,anon,authenticated;
grant execute on function public.calendar_ritiro_convalidato(uuid,uuid,text,text,int) to service_role;
-- Anche se il vecchio collegamento scompare tra verifica e attivazione, confrontare nuovamente tutti gli elementi.
create function public.calendar_controllo77(proposta_in uuid, attore text, rev int) returns boolean
language plpgsql security definer set search_path='' as $f$
declare e i011.revoca_eventi; p public.calendar_expected_renewals; w i011.r27_watch; storico_firma bytea; elenco jsonb; sig_atto bytea;
begin
 if current_setting('role',true) is distinct from 'service_role' then raise exception 'Service gateway required';end if;
 select * into e from i011.revoca_eventi where proposta=proposta_in and fase='convalida' order by istante desc limit 1;
 if not found then return true;end if;
 if e.versione is distinct from rev or e.operatore is distinct from attore then return false;end if;
 lock table public.calendar_expected_renewal_clients,public.calendar_expected_renewal_appointments in share row exclusive mode;
 select * into strict p from public.calendar_expected_renewals where id=proposta_in and version=rev and state='confirmed';
 select * into strict w from i011.r27_watch where pid=p.id and cid=p.client_ids->>0 and case_no=6 and decision='keep' and outcome='covered' and src=p.plan#>'{clients,0,source}' for share;
 if (select count(*) from public.calendar_expected_renewal_clients l where l.client_id=w.cid and l.retired_at is null)<>1 then return false;end if;
 if e.storico is not null then
  select i011.storico77(p.id,x.id,w.cid) into strict storico_firma from public.calendar_expected_renewals x where x.id<>p.id and x.client_ids ? w.cid and x.state in ('pending','confirmed');
  if e.storico is distinct from storico_firma then return false;end if;
 end if;
 select jsonb_agg(to_jsonb(a) order by a.id) into elenco from public.appointments a join public.calendar_expected_renewal_appointments m on m.appointment_id=a.id where m.proposal_id=p.id and a.status='prenotato';
 select sha256(convert_to(jsonb_build_array(to_jsonb(p),storico_firma,w.cid,w.src,w.baseline,elenco,c.updated_at,c.sessions_remaining,c.sessions_total)::text,'UTF8'))
 into strict sig_atto from public.clients c where c.id=w.cid and c.active and c.sessions_remaining=0 and c.sessions_total>0;
 return sig_atto=e.impronta;
end $f$;
revoke all on function public.calendar_controllo77(uuid,text,int) from public,anon,authenticated;
grant execute on function public.calendar_controllo77(uuid,text,int) to service_role;
do $f$
declare origin text; testo text; punto text:=$p$or exists(select from public.calendar_expected_renewals x where x.id<>p.id and x.state in ('pending','confirmed') and x.client_ids ? (c->>'id'))$p$;
begin
 select md5(btrim(prosrc)),pg_get_functiondef(oid) into strict origin,testo from pg_proc where oid='public.calendar_expected_renewal(text,text,jsonb)'::regprocedure;
 if origin<>'60a2b19363232eaf3b2f1bde31ecfcbf' or cardinality(string_to_array(testo,punto))<>2 then raise exception 'Versione non prevista';end if;
 execute replace(testo,punto,$p$or (manual and public.calendar_controllo77(p.id,p_actor_id,p.version) is not true) $p$||left(punto,-1)||$p$ and (manual and public.calendar_ritiro_convalidato(p.id,x.id,c->>'id',p_actor_id,p.version)) is not true)$p$);
end $f$;
-- Secondo controllo durante l'aggiornamento del ciclo. Occorre la transizione nativa appena eseguita nella stessa transazione.
create function public.calendar_ritiro_in_transito(precedente uuid, persona text, origine jsonb, destinazione jsonb) returns boolean
language sql stable security definer set search_path='' as $f$
 select current_setting('role',true)='service_role' and exists(
 select from public.calendar_expected_renewals n join i011.revoca_eventi e on n.id=e.proposta
 where n.id::text=current_setting('neacea.expected_activate',true) and n.state='activated'
 and n.xmin::text=mod(txid_current(),4294967296)::text
 and n.version in (e.versione,e.versione+1) and e.fase='convalida'
 and origine=n.plan#>'{clients,0,source}'
 and destinazione=jsonb_build_object('cycleId',n.plan#>>'{clients,0,cycleId}','start',n.plan->>'startDate')
 and public.calendar_ritiro_convalidato(n.id,precedente,persona,e.operatore,e.versione))
$f$;
revoke all on function public.calendar_ritiro_in_transito(uuid,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.calendar_ritiro_in_transito(uuid,text,jsonb,jsonb) to service_role;
do $f$
declare testo text; punto text:=$p$where x.client_ids @> jsonb_build_array(new.id) and x.state in ('pending','confirmed') limit 1$p$;
begin
 select pg_get_functiondef(oid) into strict testo from pg_proc where oid='public.calendar_expected_client_guard()'::regprocedure;
 if (select md5(btrim(prosrc)) from pg_proc where oid='public.calendar_expected_client_guard()'::regprocedure) is distinct from '8ed291202d17c912bd0d33498db10bc1' or cardinality(string_to_array(testo,punto))<>2 then raise exception 'Guardia non prevista';end if;
 execute replace(testo,punto,replace(punto,' limit 1',$p$ and public.calendar_ritiro_in_transito(x.id,new.id,public.calendar_pt_current_link(to_jsonb(old)),public.calendar_pt_current_link(to_jsonb(new))) is not true limit 1$p$));
end $f$;

create function public.neacea_revoca(actor text, pid_in uuid, ver int, passo text, dati jsonb) returns jsonb
language plpgsql security definer set search_path='' as $f$
declare
 p public.calendar_expected_renewals; w i011.r27_watch; r i011.revoca_eventi;
 richiesta uuid:=(dati->>'richiesta')::uuid; fp text; storico_firma bytea; sig_atto bytea; elenco jsonb; ris jsonb; esito text;
begin
 if current_setting('role',true) is distinct from 'service_role' or actor is null or ver is null then raise exception 'Accesso negato'; end if;
 perform public.calendar_audit_read(actor,'{}');
 if passo='stato' then
   select * into strict p from public.calendar_expected_renewals where id=pid_in and version=ver and state='confirmed' and plan->'individual'='true' and plan->>'serviceId'='pt11' and jsonb_array_length(client_ids)=1 and plan#>'{clients,0,sessions}'='77'::jsonb;
   select * into w from i011.r27_watch where cid=p.client_ids->>0;
   if not found or w.decision='keep' then return jsonb_build_object('stato','ordinario');end if;
   if w.pid is distinct from p.id or w.case_no is distinct from 6 or w.decision is distinct from 'hold' or w.src is distinct from p.plan#>'{clients,0,source}' then raise exception 'Posizione da verificare';end if;
   select * into r from i011.revoca_eventi e where e.proposta=pid_in and e.versione=ver and e.fase='decisione' and e.istante>clock_timestamp()-interval '10 minutes' order by e.istante desc limit 1;
   if not found then return jsonb_build_object('stato','sospeso');end if;
   if r.operatore<>actor then raise exception 'Decisione di un altro responsabile';end if;
   return jsonb_build_object('richiesta',r.operazione,'stato','sospeso_da_convalidare');
 end if;
 if richiesta is null then raise exception 'Richiesta mancante';end if;
 perform set_config('lock_timeout','3s',true);
 lock table public.appointments, public.clients, public.calendar_expected_renewals, public.calendar_expected_renewal_clients, public.calendar_expected_renewal_appointments in share row exclusive mode;
 select * into strict p from public.calendar_expected_renewals where id=pid_in and version=ver and state='confirmed' and plan->'individual'='true' and plan->>'serviceId'='pt11' and jsonb_array_length(client_ids)=1 and plan#>'{clients,0,sessions}'='77'::jsonb for update;
 select * into strict w from i011.r27_watch where cid=p.client_ids->>0 and pid=pid_in and case_no=6 and decision='hold' and src=p.plan#>'{clients,0,source}' for update;
 if (select count(*) from public.calendar_expected_renewal_clients a where a.client_id=w.cid and a.retired_at is null)<>1 or
 not exists(select from public.calendar_expected_renewal_clients a where a.proposal_id=p.id and a.client_id=w.cid and a.retired_at is null and a.source_key=(w.src->>'cycleId')||'|'||(w.src->>'start')) then raise exception 'Collegamento non univoco';end if;
 if exists(select from public.calendar_expected_renewals o where o.id<>pid_in and o.client_ids ? w.cid and o.state in ('pending','confirmed')) then
  select i011.storico77(pid_in,o.id,w.cid) into strict storico_firma from public.calendar_expected_renewals o where o.id<>pid_in and o.client_ids ? w.cid and o.state in ('pending','confirmed');
  if storico_firma is null then raise exception 'Altra proposta aperta. Verificare anche la posizione storica prima di revocare.'; end if;
 end if;
 select jsonb_agg(to_jsonb(a) order by a.id), md5(string_agg(concat_ws(':',a.id,a.date,a.start_time,a.duration_min,a.operator_id),',' order by a.id))
 into elenco,fp from public.appointments a join public.calendar_expected_renewal_appointments m on m.appointment_id=a.id where m.proposal_id=pid_in and a.status='prenotato';
 if jsonb_array_length(elenco) is distinct from 77 or fp is null or (w.baseline is not null and w.baseline<>fp) then raise exception 'Copertura o impronta variata';end if;
 select sha256(convert_to(jsonb_build_array(to_jsonb(p),storico_firma,w.cid,w.src,fp,elenco,c.updated_at,c.sessions_remaining,c.sessions_total)::text,'UTF8'))
 into strict sig_atto from public.clients c where c.id=w.cid and c.active and c.sessions_remaining=0 and c.sessions_total>0;
 if passo='decisione' and dati->>'scelta'='revoca_per_77' and dati->'lezioni'='77'::jsonb then
  if exists(select from i011.revoca_eventi e where e.proposta=pid_in and e.versione=ver and e.fase='decisione' and e.istante>clock_timestamp()-interval '10 minutes') then raise exception 'Decisione già registrata. Rileggere la pratica';end if;
  insert into i011.revoca_eventi(operazione,fase,proposta,versione,operatore,impronta,lezioni,prima,esito,storico)
  values(richiesta,passo,pid_in,ver,actor,sig_atto,77,w.decision,'revoca_per_77',storico_firma);
  return jsonb_build_object('richiesta',richiesta,'stato','sospeso_da_convalidare');
 end if;
 if passo is distinct from 'convalida' or dati#>>'{verifica,id}' is distinct from pid_in::text or dati#>>'{verifica,version}' is distinct from ver::text then raise exception 'Richiesta incompleta';end if;
 select * into strict r from i011.revoca_eventi e where e.operazione=richiesta and e.fase='decisione' and e.proposta=p.id and e.versione=p.version and e.operatore=actor and e.esito='revoca_per_77'
 and e.istante>clock_timestamp()-interval '10 minutes' and e.impronta=sig_atto;
 -- Si verifica prima lo stato proposto in memoria, senza alterare la sospensione.
 w.decision:=case r.esito when 'revoca_per_77' then 'keep' end;
 w.baseline:=fp;
 esito:=i011.r27_check(w);
 if esito is distinct from 'covered' then raise exception 'Copertura non convalidata (%)',esito;end if;
 -- Effetto atomico. Un rifiuto della verifica nativa annulla la transizione.
 update i011.r27_watch t set decision=w.decision,baseline=fp,outcome=esito,checked_at=clock_timestamp()
 where t.cid=w.cid and t.pid=p.id and t.decision=r.prima and t.src=w.src;
 if not found then raise exception 'Sospensione cambiata';end if;
 insert into i011.revoca_eventi(operazione,fase,proposta,versione,operatore,impronta,lezioni,prima,esito,storico)
 values(richiesta,passo,pid_in,ver,actor,sig_atto,77,r.prima,esito,storico_firma);
 ris:=public.calendar_expected_renewal(actor,'verify_individual',dati->'verifica');
 if coalesce(ris->>'proof','') !~ '^[a-f0-9]{64}$' then raise exception 'Manca la verifica nativa';end if;
 return ris;
end $f$;
revoke all on function public.neacea_revoca(text,uuid,int,text,jsonb) from public,anon,authenticated;
grant execute on function public.neacea_revoca(text,uuid,int,text,jsonb) to service_role;

do $check$
declare r record;
begin
  for r in select * from (values
    ('calendar_pt_checks.choice_activation_guard(uuid)', 'a61419398be452ca6159a69095536fb642ad7178a02c380a1af5afbcbe0c0a49', true),
    ('calendar_pt_checks.choice_confirm(text, jsonb)', 'cf6ed0918357d02884521f3276861e2e6a855bc89ba4945010ac510a12fea02b', true),
    ('calendar_pt_checks.confirmed_choice(uuid, integer, jsonb, jsonb, jsonb)', '826aeb053b3353b0fe094417a6f4e10642b4bdd5d1696db7df8dbab09277df1e', true),
    ('calendar_pt_checks.recheck_edit(uuid, text, jsonb, boolean)', '0a8d963b59567016f1bcfe59b581462fa0b10a8346be0d50382521bf434bf399', true),
    ('calendar_pt_checks.same_patterns(jsonb, jsonb, jsonb)', 'ae8cb514c44d59364a7e6e3fcaafaef768149d8f735adb6ea5a9801a2c769015', true),
    ('calendar_pt_checks.validate_choice(jsonb, jsonb, jsonb)', 'a8c10498c7349a7c60403bd5043088c15680978fec9c2951a06eaea6de886122', true),
    ('i011.storico77(uuid, uuid, text)', 'bd2a333685e930608d36445b2d8f94a722deb10f0b0de5dca0a63df070179361', false),
    ('public.calendar_controllo77(uuid, text, integer)', '4c5a01736cf81d59fffc0db233ff5b62090f2544c7e2db7d0b4f0c159f12fc95', true),
    ('public.calendar_expected_client_guard()', '6dd1963c01e5ebd61eb2fb62f85a3fcbf0664bcdc52641bf4496e9f009800d01', true),
    ('public.calendar_expected_renewal(text, text, jsonb)', 'c9572749969872bb8092a974973630e4d1cfd6dcffbcb9fdccf74be29351a174', true),
    ('public.calendar_pt_pending_activate(text, text, jsonb)', '142d6275b0856e9760006a32b58b3f7b871aa50c29430668ea5b7ac53d20ea8c', true),
    ('public.calendar_pt_review_confirm(text, jsonb)', '0d72ed4df84602df38744fe7850801e29a292852b3426773419a506e4b8f9660', true),
    ('public.calendar_pt_schedule_confirm(text, jsonb)', 'ac04234ebec56bdb16847a79451cb734625a4577996ee58208bfeaae2e6ce0f4', true),
    ('public.calendar_ritiro_convalidato(uuid, uuid, text, text, integer)', 'e009dbfeb50cca6344060ebeffd9c6e657dd994194e9a86eb9a6d815b3d458a9', true),
    ('public.calendar_ritiro_in_transito(uuid, text, jsonb, jsonb)', '6a863f8a2a811d4f747f33178426bc0f83673b79ead96e93200e5e122ae2ad47', true),
    ('public.neacea_revoca(text, uuid, integer, text, jsonb)', 'b84bf734ca6fa9f75d47f420dc3d0dc7eff2afde9adb967a3d7f964e8d0ba8c1', true),
    ('rinnovi_v2.completa(text, uuid, integer, integer, jsonb, boolean)', '9f5130304ae94bbc35abe5098a1191c9e7112cbc928228d2e4bf3ec67ebe1122', false)
  ) as expected(fn, digest, backend) loop
    if encode(sha256(convert_to(pg_get_functiondef(r.fn::regprocedure),'UTF8')),'hex') is distinct from r.digest
      or pg_get_userbyid((select proowner from pg_proc where oid=r.fn::regprocedure)) <> current_user
      or has_function_privilege('anon',r.fn,'execute')
      or has_function_privilege('authenticated',r.fn,'execute')
      or has_function_privilege('service_role',r.fn,'execute') is distinct from r.backend
    then raise exception 'Definizione o permessi inattesi per %',r.fn; end if;
  end loop;
end $check$;

notify pgrst, 'reload schema';
