-- Riesame della Direzione. Nessuna modifica alle pratiche in fase di installazione.
begin;
set local lock_timeout='3s';
create schema calendar_review;
revoke all on schema calendar_review from public, anon, authenticated, service_role;
create table calendar_review.restore_point (
 signature text primary key, previous_definition text not null, installed_hash text
);
insert into calendar_review.restore_point(signature,previous_definition)
select name,pg_get_functiondef(name::regprocedure) from
(values ('i011.r27_check(i011.r27_watch)'),('rinnovi_v2.attiva_posti(text,uuid,integer)')) f(name);

create table calendar_review.approvals (
 pid uuid primary key, actor text not null, revision int not null, original jsonb not null,
 decision jsonb not null, accepted jsonb not null, approved_at timestamptz not null default clock_timestamp()
);
-- Ricorrenze del periodo di riferimento e chiusure operative i011.
create function calendar_review.holiday(d date) returns boolean language sql immutable set search_path='' as $$
 select (extract(month from d),extract(day from d)) in ((12,25),(12,26),(1,1),(1,6))
$$;
-- Una data già occupata non si rigenera. Il riscontro include anche i collegamenti orfani.
create function calendar_review.inspect(pid_in uuid) returns jsonb language plpgsql set search_path='' as $$
declare
 p public.calendar_expected_renewals; c public.clients; w i011.r27_watch;
 a public.appointments; spec jsonb; src jsonb; meta jsonb; ledger jsonb;
 pair boolean; cid text; spent int; planned int; last_day date; last_common date;
 n int; start_day date; first_day date; today date:=(now() at time zone 'Europe/Rome')::date;
 seats jsonb:='[]'; dangling jsonb; shared jsonb:='[]'; other jsonb; charges jsonb:='{}';
 remaining jsonb:='{}'; legacy jsonb:='[]'; alt jsonb:='[]'; watches jsonb:='[]';
begin
 select * into strict p from public.calendar_expected_renewals where id=pid_in;
 pair:=p.plan->>'serviceId'='pt12';
 n:=(p.plan#>>'{clients,0,sessions}')::int;
 if p.state not in ('pending','confirmed') or p.plan->>'serviceId' not in ('pt11','pt12') or pair is null
  or n is null or n not between 1 and 100 or jsonb_array_length(p.client_ids)<>(case when pair then 2 else 1 end)
  or jsonb_array_length(p.plan->'clients') is distinct from jsonb_array_length(p.client_ids)
  or coalesce(p.plan->>'issue','')<>'' or p.plan ?| array['individual','pendingReplan','deferUntil','choice','openDates','replacements']
  or (p.plan ? 'future' and not exists(select from calendar_review.approvals r where r.pid=p.id and r.revision=p.version))
  or coalesce((p.plan->>'fixedMinutes')::int,60)<>60
  or nullif(p.plan->>'startDate','') is null or coalesce(jsonb_array_length(p.plan->'slots'),0) not between 1 and 7
  or exists(select from jsonb_array_elements(p.plan->'slots') z where (z->>'duration')::int is distinct from 60 or
       (z->>'day')::int not between 0 and 6 or nullif(z->>'operatorId','') is null or z->>'time' is null)
  or (select count(distinct z->>'day') from jsonb_array_elements(p.plan->'slots') z)<>jsonb_array_length(p.plan->'slots')
  or exists(select from rinnovi_v2.versamenti v where v.id=p.id::text)
  or exists(select from rinnovi_v2.consegne v where v.id=p.id::text and v.destinazione='Incassi')
  or exists(select from public.calendar_expected_renewal_clients l where l.proposal_id=p.id and
        (l.retired_at is not null or not p.client_ids ? l.client_id))
 then raise exception 'Proposta speciale, chiusa o incoerente';end if;
 if (select count(distinct x) from jsonb_array_elements_text(p.client_ids) x)<>jsonb_array_length(p.client_ids)
 then raise exception 'Cliente ripetuto';end if;
 for cid in select jsonb_array_elements_text(p.client_ids) loop
  select * into strict c from public.clients where id=cid;
  select value into strict spec from jsonb_array_elements(p.plan->'clients') where value->>'id'=cid;
  src:=public.calendar_pt_current_link(to_jsonb(c));
  if c.active is not true or c.stato_abbonamento ~* 'ibern|non\s+rinnova|eliminat'
   or c.pt_partner_id is distinct from (select value from jsonb_array_elements_text(p.client_ids) where value<>cid)
   or (c.package_types-'Nutrizione') is distinct from jsonb_build_array(case when pair then 'PT 1:2' else 'PT 1:1' end)
   or nullif(src->>'start','') is null or src is distinct from spec->'source'
   or (spec->>'sessions')::int is distinct from n or jsonb_typeof(spec->'amount') is distinct from 'number'
   or (spec->>'amount')::numeric<0 or round((spec->>'amount')::numeric,2)<>(spec->>'amount')::numeric
   or nullif(spec->>'cycleId','') is null or spec->>'cycleId'=src->>'cycleId'
   or (select count(*) from public.calendar_expected_renewal_clients l where l.client_id=cid and l.proposal_id=p.id
       and l.source_key=concat(src->>'cycleId','|',src->>'start') and l.retired_at is null)<>1
   or exists(select from public.calendar_expected_renewals x where x.id<>p.id and x.state in ('pending','confirmed')
       and (x.client_ids ? cid or x.plan#>'{future,people}' ? cid))
  then raise exception 'Partecipanti o ciclo non univoci';end if;
  select * into w from i011.r27_watch z where z.cid=c.id;
  if found then
   if w.pid is distinct from p.id or w.src is distinct from src or w.decision is null or w.decision not in ('keep','conflict')
    then raise exception 'Verifica del ciclo sospesa';end if;
   watches:=watches||jsonb_build_array(to_jsonb(w)-'checked_at');
  end if;
  if nullif(src->>'cycleId','') is null then
   if w.pid is distinct from p.id or w.decision is distinct from 'keep' or i011.r27_check(w) is distinct from 'covered'
    then raise exception 'Identità storica non dimostrata';end if;
   legacy:=legacy||jsonb_build_array(cid);
  end if;
  ledger:=substring(c.notes from '\[NEACEA-PACKAGE-LEDGER-V1\]\s*([\s\S]*?)\s*\[/NEACEA-PACKAGE-LEDGER-V1\]')::jsonb;
  if (ledger is null and (not legacy ? cid or c.notes like '%NEACEA-PACKAGE-LEDGER-V1%'))
    or (ledger is not null and (ledger->>'version' is distinct from '1' or
      regexp_count(c.notes,'\[NEACEA-PACKAGE-LEDGER-V1\]')<>1 or
      ledger#>>'{cycles,-1,id}' is distinct from src->>'cycleId' or ledger#>>'{cycles,-1,startDate}' is distinct from src->>'start'
      or coalesce(ledger#>>'{cycles,-1,closedAt}','')<>'' or (ledger#>>'{cycles,-1,sessionsTotal}')::int is distinct from c.sessions_total
      or (select count(*) from jsonb_array_elements(ledger->'cycles') j where coalesce(j->>'closedAt','')='')<>1
      or exists(select from jsonb_array_elements(ledger->'cycles') j where j->>'id'=spec->>'cycleId')))
   then raise exception 'Registro del ciclo incoerente';end if;
  select count(*) filter(where used),count(*) filter(where reserved),max(d) filter(where used or reserved)
  into spent,planned,last_day from (
   select t.date d,public.calendar_uses_current_session(to_jsonb(t),to_jsonb(c)) used,
    t.status='prenotato' and public.calendar_planning_in_current(to_jsonb(t),to_jsonb(c)) reserved
    from public.appointments t where t.client_ids ? c.id and t.status<>'annullato' and t.service_id in ('pt11','pt12','circuit')
  ) q;
  if c.sessions_total is null or c.sessions_total<=0 or planned is distinct from c.sessions_remaining or spent+planned<>c.sessions_total or last_day is null
    or exists(select from public.appointments t where t.client_ids ? c.id and t.status='prenotato' and t.date<today
       and public.calendar_planning_in_current(to_jsonb(t),to_jsonb(c)))
   then raise exception 'Presenze e saldo da verificare';end if;
  last_common:=greatest(last_common,last_day);
  charges:=charges||jsonb_build_object(cid,((spec->>'amount')::numeric*100)::bigint);
  remaining:=remaining||jsonb_build_object(cid,planned);
 end loop;
 select min(last_common+i) into first_day from generate_series(1,370) i
 where exists(select from jsonb_array_elements(p.plan->'slots') z where (z->>'day')::int=extract(dow from last_common+i))
 and not exists(select from i011.closed_day h where h.day=last_common+i)
 and not calendar_review.holiday(last_common+i);
 start_day:=greatest(first_day,(p.plan->>'startDate')::date);
 if first_day is null or start_day<today or calendar_review.holiday(start_day)
   or exists(select from i011.closed_day h where h.day=start_day)
 then raise exception 'Decorrenza da definire';end if;
 select coalesce(jsonb_agg(m.appointment_id order by m.appointment_id),'[]') into dangling
 from public.calendar_expected_renewal_appointments m left join public.appointments t on m.appointment_id=t.id
 where m.proposal_id=p.id and t.id is null;
 if exists(select from public.appointments t where t.status<>'annullato' and strpos(t.notes,'[RINNOVO-PREVISTO '||p.id||']')>0
   and not exists(select from public.calendar_expected_renewal_appointments m where m.proposal_id=p.id and m.appointment_id=t.id))
 then raise exception 'Prenotazione senza collegamento';end if;
 for a in select t.* from public.appointments t join public.calendar_expected_renewal_appointments m on t.id=m.appointment_id
   where m.proposal_id=p.id order by t.date,t.start_time,t.id loop
  meta:=public.calendar_pt_session(to_jsonb(a))->'participants';
  if a.status is distinct from 'prenotato' or a.client_ids is distinct from p.client_ids or a.service_id is distinct from p.plan->>'serviceId' or a.duration_min is distinct from 60
    or a.date<start_day or a.date<today or calendar_review.holiday(a.date)
    or strpos(a.notes,'[RINNOVO-PREVISTO '||p.id||']')=0 or regexp_count(a.notes,'\[RINNOVO-PREVISTO ')<>1
    or regexp_count(a.notes,'\[NEACEA-PT-SESSION-V1\]')<>1
    or meta is distinct from (select jsonb_object_agg(j->>'id',jsonb_build_object('cycleId',j->>'cycleId','start',p.plan->>'startDate','status','prenotato')) from jsonb_array_elements(p.plan->'clients') j)
    or not exists(select from jsonb_array_elements(p.plan->'slots') z where z->>'operatorId'=a.operator_id
         and (z->>'day')::int=extract(dow from a.date) and (z->>'time')::time=a.start_time)
    or public.calendar_pt_transfer_has_role(a.operator_id,array['pt','personal_trainer']) is not true
    or exists(select from i011.closed_day h where h.day=a.date)
    or exists(select from i011.closed_interval h where h.day=a.date and (h.trainer is null or h.trainer=a.operator_id)
          and h.lo<extract(epoch from a.start_time)/60+60 and h.hi>extract(epoch from a.start_time)/60)
    or public.calendar_rinnovi_fascia(a.operator_id,a.date,a.start_time,60) is not true
   then raise exception 'Seduta, durata, trainer o giorno da verificare';end if;
  if exists(select from public.clients t where a.client_ids ? t.id and t.pt_assegnato is distinct from a.operator_id)
   then alt:=alt||jsonb_build_array(a.id);end if;
  if exists(select from public.appointments b where b.id<>a.id and b.status<>'annullato' and b.date=a.date
   and b.start_time<a.start_time+(60+coalesce(a.buffer_min,0))*interval '1 minute'
   and a.start_time<b.start_time+(b.duration_min+coalesce(b.buffer_min,0))*interval '1 minute'
   and (b.client_ids ?| array(select jsonb_array_elements_text(p.client_ids)) or (b.service_id='blocco' and nullif(b.operator_id,'') is null)
     or (b.operator_id=a.operator_id and (pair or b.service_id<>'pt11' or b.start_time>=a.start_time+interval '60 minutes'
           or a.start_time>=b.start_time+b.duration_min*interval '1 minute'))))
  then raise exception 'Doppione, blocco o impegno non compatibile';end if;
  if exists(with busy as (
    select t.id,t.start_time lo,t.start_time+t.duration_min*interval '1 minute' hi,t.operator_id tr,jsonb_array_length(t.client_ids) places
    from public.appointments t where t.date=a.date and t.status<>'annullato' and t.service_id in ('pt11','pt12','circuit')
     and t.start_time<a.start_time+interval '60 minutes' and a.start_time<t.start_time+t.duration_min*interval '1 minute'
   ),points as (select greatest(lo,a.start_time) pivot from busy group by 1)
   select from points join busy on lo<=pivot and pivot<hi group by pivot
    having sum(places)>6 or count(*) filter(where tr=a.operator_id)>2)
   then raise exception 'Capienza o compresenza non consentita';end if;
  select coalesce(jsonb_agg(jsonb_build_array(a.id,b.id,b.date,b.start_time,b.duration_min,b.operator_id) order by b.id),'[]') into other
   from public.appointments b where b.id<>a.id and b.status<>'annullato' and b.date=a.date and b.operator_id=a.operator_id
    and b.start_time<a.start_time+interval '60 minutes' and a.start_time<b.start_time+b.duration_min*interval '1 minute';
  shared:=shared||other;
  seats:=seats||jsonb_build_array(jsonb_build_object('id',a.id,'d',a.date,'time',a.start_time,'tr',a.operator_id,'people',a.client_ids,'links',meta));
 end loop;
 if jsonb_array_length(seats)+jsonb_array_length(dangling)>n or jsonb_array_length(seats)<>(select count(distinct j->>'d') from jsonb_array_elements(seats) j)
   or (legacy<>'[]' and jsonb_array_length(seats)<>n)
 then raise exception 'Copertura o doppioni da verificare';end if;
 return jsonb_build_object('id',p.id,'version',p.version,'state',p.state,'plan',p.plan,'people',p.client_ids,'remaining',remaining,
   'start',start_day,'first',first_day,'seats',seats,'missing',n-jsonb_array_length(seats),'dangling',dangling,
   'charges',charges,'legacy',legacy,'alternate',alt,'shared',shared,'watches',watches);
end $$;

-- Estensioni puntuali con controllo della revisione installata. I controlli
-- preesistenti di origine, agenda, buffer, saldo e calendario restano attivi.
do $$
declare src text; amended text;
begin
 src:=pg_get_functiondef('i011.r27_check(i011.r27_watch)'::regprocedure);
 if md5(src)<>'f9795bb64131f4cbc3162672fea599fe' then raise exception 'Revisione del controllo cambiata';end if;
 amended:=replace(src,'sz is distinct from (spec->>''sessions'')::int',
 $rule$(sz is distinct from (spec->>'sessions')::int and not exists(
   select from calendar_review.approvals d where d.pid=r.id and d.revision=r.version
    and d.accepted->'plan'=r.plan and d.accepted->'people'=r.client_ids
    and d.decision->'missing'=d.accepted->'missing' and (d.decision->>'missing')::int>0
    and (spec->>'sessions')::int=sz+(d.decision->>'missing')::int
    and jsonb_array_length(d.accepted->'seats')=sz
    and not exists(select from jsonb_array_elements(d.accepted->'seats') item where not exists(
      select from public.appointments t join public.calendar_expected_renewal_appointments m on t.id=m.appointment_id
       where m.proposal_id=r.id and t.id=item->>'id' and t.date=(item->>'d')::date and t.start_time=(item->>'time')::time
       and t.operator_id=item->>'tr' and t.status='prenotato' and t.duration_min=60 and t.client_ids=item->'people'
       and public.calendar_pt_session(to_jsonb(t))->'participants'=item->'links'))))$rule$);
 if amended=src then raise exception 'Controllo copertura non riconosciuto';end if;
 -- Un controllo monoutente non riconosce le due posizioni della coppia dopo l'attivazione.
 src:=amended;
 amended:=replace(src,$old$return 'source_changed';$old$,$rule$
 if w.decision='keep' and exists(
   select from public.calendar_expected_renewals x join calendar_review.approvals d on d.pid=x.id and d.revision+1=x.version
    join public.calendar_audit_log z on z.entity_id=x.id::text and z.action='expected_renewal_activate'
     and z.actor_operator_id=d.actor and z.client_ids=x.client_ids
   where x.id=w.pid and x.state='activated' and x.plan->>'serviceId'='pt12' and x.client_ids ? w.cid
    and d.accepted->'plan'=x.plan and d.accepted->'people'=x.client_ids and d.decision->'votes'=x.client_ids
    and (select count(distinct t.id) from jsonb_array_elements(x.plan->'clients') j
      join public.clients t on t.id=j->>'id' and t.active and x.client_ids ? t.id
      join public.calendar_expected_renewal_clients l on l.proposal_id=x.id and l.client_id=t.id
      join rinnovi_v2.posizioni y on y.proposta=x.id and y.versione=d.revision and y.persona=t.id
       and y.ciclo=j->>'cycleId' and y.origine=j->'source' and y.crediti=(j->>'sessions')::int
       and y.centesimi=(d.decision->'amounts'->>t.id)::bigint
      where (t.id<>w.cid or j->'source'=w.src)
       and public.calendar_pt_current_link(to_jsonb(t))=jsonb_build_object('cycleId',j->>'cycleId','start',x.plan->>'startDate'))=2
 ) then return 'covered'; end if;
 return 'source_changed';$rule$);
 if amended=src then raise exception 'Controllo coppia non riconosciuto';end if;
 execute amended;
 src:=pg_get_functiondef('rinnovi_v2.attiva_posti(text,uuid,integer)'::regprocedure);
 if md5(src)<>'09876c19b2e318704bcaad2838d8dbe7' then raise exception 'Revisione coppia cambiata';end if;
 amended:=replace(src,$old$cc.pt_assegnato is distinct from j->>'tr'$old$,
 $rule$(cc.pt_assegnato is distinct from j->>'tr' and not exists(
   select from calendar_review.approvals d cross join lateral jsonb_array_elements(d.accepted->'seats') seat
   where d.pid=p.id and d.revision=p.version and d.accepted->'plan'=p.plan and seat=j
    and d.decision->'alternate' ? (j->>'id')
    and exists(select from jsonb_array_elements(p.plan->'slots') slot
      where slot->>'operatorId'=j->>'tr' and (slot->>'day')::int=extract(dow from (j->>'d')::date)
       and (slot->>'time')::time=(j->>'time')::time)))$rule$);
 if amended=src then raise exception 'Controllo trainer non riconosciuto';end if;
 execute amended;
end $$;

-- Non si ricostruiscono versamenti. Un vecchio ciclo privo di registro
-- richiede il riscontro completo della proposta e della relativa origine.
create function calendar_review.ledger(c public.clients,src jsonb) returns jsonb language plpgsql set search_path='' as $$
declare l jsonb;
begin
 l:=substring(c.notes from '\[NEACEA-PACKAGE-LEDGER-V1\]\s*([\s\S]*?)\s*\[/NEACEA-PACKAGE-LEDGER-V1\]')::jsonb;
 if l is null then
  if src->>'cycleId' is distinct from '' or c.notes like '%NEACEA-PACKAGE-LEDGER-V1%' or
    public.calendar_pt_current_link(to_jsonb(c)) is distinct from src then raise exception 'Fonte storica incoerente';end if;
  l:=jsonb_build_object('version',1,'createdAt',now(),'cycles',jsonb_build_array(jsonb_build_object(
   'id','','source','legacy','legacy',true,'startDate',src->>'start','closedAt','','sessionsTotal',c.sessions_total,
   'amount',c.importo,'legacyPaymentStatus',c.stato_pagamento,'payments','[]'::jsonb)));
 end if;
 return l;
end $$;

create function calendar_review.single_cycle(c public.clients,p public.calendar_expected_renewals,ts timestamptz)
 returns jsonb language plpgsql set search_path='' as $$
declare
 spec jsonb:=p.plan#>'{clients,0}'; src jsonb:=spec->'source'; l jsonb:=calendar_review.ledger(c,src);
 re constant text:='\[NEACEA-PACKAGE-LEDGER-V1\]\s*([\s\S]*?)\s*\[/NEACEA-PACKAGE-LEDGER-V1\]';
 sr constant text:='\[NEACEA-SCHEDULE-V1\]\s*([\s\S]*?)\s*\[/NEACEA-SCHEDULE-V1\]';
 note text:=btrim(regexp_replace(c.notes,re,'','g')); schedule jsonb:=substring(c.notes from sr)::jsonb;
 next_link jsonb:=jsonb_build_object('cycleId',spec->>'cycleId','start',p.plan->>'startDate');
 patch jsonb;
begin
 if c.sessions_remaining<>0 or c.id<>spec->>'id' or c.pt_partner_id is not null then raise exception 'Credito precedente aperto';end if;
 if schedule is not null then
  if schedule->'cycle' is distinct from src or regexp_count(c.notes,'\[NEACEA-SCHEDULE-V1\]')<>1 then raise exception 'Orari cambiati';end if;
  note:=btrim(regexp_replace(note,sr,'','g'))||E'\n[NEACEA-SCHEDULE-V1]'||jsonb_set(schedule,'{cycle}',next_link)::text||'[/NEACEA-SCHEDULE-V1]';
 elsif c.notes like '%NEACEA-SCHEDULE-V1%' then raise exception 'Orari non leggibili';end if;
 l:=jsonb_set(l,'{cycles,-1}',l#>'{cycles,-1}'||jsonb_build_object('closedAt',ts,'sessionsRemainingAtClose',0,
    'sessionsCompletedAtClose',c.sessions_total,'sessionsScheduledAtClose',0));
 l:=jsonb_set(l,'{cycles}',(l->'cycles')||jsonb_build_array(jsonb_build_object(
   'id',spec->>'cycleId','startDate',p.plan->>'startDate','createdAt',ts,'closedAt','','sessionsTotal',spec->'sessions',
   'sessionDurationMin',60,'source','renewal','legacy',false,'amount',spec->'amount','openingPaidAmount',0,'payments','[]'::jsonb,
   'frequency',c.package_frequency,'days',c.giorni_settimana,'operatorId',c.pt_assegnato,'proposalId',p.id)))||jsonb_build_object('updatedAt',ts);
 note:=note||E'\n[NEACEA-PACKAGE-LEDGER-V1]'||l::text||'[/NEACEA-PACKAGE-LEDGER-V1]';
 patch:=jsonb_build_object('id',c.id,'notes',note,'sessions_total',spec->'sessions','sessions_remaining',spec->'sessions',
   'package_start',p.plan->>'startDate','data_conferma',p.plan->>'startDate','importo',spec->'amount','stato_pagamento','Da pagare','updated_at',ts);
 if public.calendar_pt_current_link(to_jsonb(c)||patch) is distinct from next_link then raise exception 'Ciclo risultante incoerente';end if;
 return patch;
end $$;

create function calendar_review.decisions(v jsonb) returns jsonb language sql immutable set search_path='' as $$
 select jsonb_build_object('confirm',true,'start',v->'start','missing',v->'missing','dangling',v->'dangling',
  'alternate',v->'alternate','shared',v->'shared','legacy',v->'legacy','amounts',v->'charges',
  'votes',v->'people','zero',exists(select from jsonb_each_text(v->'charges') z where z.value='0'),
  'later',(v->>'start')::date>(v->>'first')::date)
$$;

create function calendar_review.review_fields(v jsonb) returns jsonb language sql immutable set search_path='' as $$
 select v-'remaining'
$$;

create function calendar_review.review(actor text,pid_in uuid,rev int,operation text,request jsonb)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v jsonb; verified jsonb; approve jsonb; rec calendar_review.approvals; p public.calendar_expected_renewals;
 c public.clients; w i011.r27_watch; r public.appointments; f jsonb; j jsonb; spec jsonb;
 payload jsonb; s jsonb; booked jsonb:='[]'; newplan jsonb; dest text; note text; ts timestamptz:=clock_timestamp();
 rid uuid:=gen_random_uuid(); pair boolean; fp text;
begin
 if current_setting('role',true) is distinct from 'service_role' then raise exception 'Server richiesto';end if;
 perform public.calendar_audit_read(actor,'{}');
 if operation is null or operation not in ('preview','confirm','activate') then raise exception 'Operazione non valida';end if;
 perform set_config('lock_timeout','5s',true);
 if operation<>'preview' then
  lock table public.appointments, public.clients, public.calendar_expected_renewals,
   public.calendar_expected_renewal_appointments,public.calendar_expected_renewal_clients,
   rinnovi_v2.versamenti,rinnovi_v2.consegne,i011.r27_watch in share row exclusive mode;
  lock table public.operators,public.operator_system_roles,public.operator_availability,
    i011.closed_day,i011.closed_interval in share mode;
  perform public.calendar_audit_read(actor,'{}');
 end if;
 select * into strict p from public.calendar_expected_renewals where id=pid_in;
 if p.version is distinct from rev then raise exception 'Versione superata';end if;
 v:=calendar_review.inspect(pid_in);
 if operation='preview' then return v;end if;
 pair:=p.plan->>'serviceId'='pt12';
 if operation='confirm' then
  approve:=request->'decision';
  if request->'snapshot' is distinct from v then raise exception 'Agenda o ciclo cambiati';end if;
  if approve is distinct from calendar_review.decisions(v) then raise exception 'Confermare le decisioni della Direzione';end if;
  if exists(select from calendar_review.approvals where pid=pid_in) then raise exception 'Già confermato';end if;
  dest:=v->>'start';
  newplan:=p.plan||jsonb_build_object('startDate',dest,'fixedMinutes',60);
  for j in select value from jsonb_array_elements(v->'seats') loop
   select jsonb_object_agg(k.key,k.value||jsonb_build_object('start',dest)) into s from jsonb_each(j->'links') k;
   booked:=booked||jsonb_build_array(j||jsonb_build_object('links',s));
  end loop;
  if pair then
   f:=jsonb_build_object('id',p.id,'rev',rev+1,'mode','coppia','ready',true,'votes',approve->'votes',
       'people',p.client_ids,'start',dest,'n',p.plan#>'{clients,0,sessions}','shares',approve->'amounts',
       'price',(select sum(value::bigint) from jsonb_each_text(approve->'amounts')),'rows',booked);
   newplan:=newplan||jsonb_build_object('future',f);
   insert into rinnovi_v2.decisioni(pid,versione,attore,k,richiesta,esito)
    values(p.id,rev+1,actor,case when p.state='confirmed' then '@confirm' else 'conferma-adesioni' end,approve,f);
  end if;
  -- La bozza resta interna. Il trigger della coppia richiede prima la decisione e poi la conferma.
  update public.calendar_expected_renewals set plan=newplan,version=version+1,updated_at=ts where id=p.id;
  perform set_config('neacea.expected_edit',p.id::text,true);
  for j in select value from jsonb_array_elements(booked) loop
   select * into strict r from public.appointments where id=j->>'id';
   s:=jsonb_set(public.calendar_pt_session(to_jsonb(r)),'{participants}',j->'links');
   note:=regexp_replace(r.notes,'\[NEACEA-PT-SESSION-V1\][\s\S]*?\[/NEACEA-PT-SESSION-V1\]',
      '[NEACEA-PT-SESSION-V1]'||replace(s::text,chr(92),chr(92)||chr(92))||'[/NEACEA-PT-SESSION-V1]');
   if note<>r.notes then
    perform public.calendar_audit_write(actor,'owner','calendar',rid,'save',jsonb_build_object(
        'appointment',to_jsonb(r)||jsonb_build_object('notes',note),'expected',to_jsonb(r)));
   end if;
  end loop;
  perform set_config('neacea.expected_edit','',true);
  if p.state='pending' then
   perform set_config('i011.transition',jsonb_build_object('id',actor,'proposal',p.id,'action','confirm')::text,true);
   update public.calendar_expected_renewals set state='confirmed' where id=p.id;
   perform set_config('i011.transition','',true);
   if pair then update public.calendar_expected_renewals set version=version+1 where id=p.id;end if;
   for r in select a.* from public.appointments a join public.calendar_expected_renewal_appointments m
     on m.appointment_id=a.id where m.proposal_id=p.id loop
    perform public.calendar_audit_write(actor,'owner','calendar',rid,'save',jsonb_build_object('appointment',to_jsonb(r),'expected',to_jsonb(r)));
   end loop;
   perform public.calendar_expected_audit(actor,'confirm',p.id,rid);
  else
   perform public.calendar_expected_audit(actor,'edit',p.id,rid);
  end if;
  select * into strict p from public.calendar_expected_renewals where id=pid_in;
  -- Il ramo storico consente di staccare solo riferimenti esattamente elencati e privi di seduta.
  perform set_config('neacea.audit_context',jsonb_build_object('id',actor,'role','owner','source','calendar','request_id',rid)::text,true);
  delete from public.calendar_expected_renewal_appointments m where m.proposal_id=p.id
    and (approve->'dangling') ? m.appointment_id and not exists(select from public.appointments a where a.id=m.appointment_id);
  perform set_config('neacea.audit_context','',true);
  insert into calendar_review.approvals values(p.id,actor,p.version,v,approve,'{}',ts);
  verified:=calendar_review.inspect(pid_in);
  update calendar_review.approvals set accepted=calendar_review.review_fields(verified) where pid=pid_in;
  select * into w from i011.r27_watch t where t.cid=p.client_ids->>0 and t.pid=p.id;
  if found and w.decision='conflict' then
   if pair or not ((jsonb_array_length(approve->'shared')>0 and w.outcome='review')
      or (jsonb_array_length(approve->'dangling')=(approve->>'missing')::int and (approve->>'missing')::int>0 and w.outcome='changed'))
    then raise exception 'Segnalazione non risolta';end if;
   select md5(string_agg(concat_ws(':',t.id,t.date,t.start_time,t.duration_min,t.operator_id),',' order by t.id)) into fp
    from public.appointments t join public.calendar_expected_renewal_appointments m on m.appointment_id=t.id
    where m.proposal_id=p.id and t.status='prenotato';
   if jsonb_array_length(approve->'dangling')=0 and fp is distinct from w.baseline then raise exception 'Date cambiate';end if;
   w.decision:='keep';w.baseline:=fp;
   if i011.r27_check(w) is distinct from 'covered' then raise exception 'Disponibilità da verificare';end if;
   update i011.r27_watch set decision=w.decision,baseline=fp,outcome='covered',checked_at=ts where cid=w.cid and pid=w.pid;
  end if;
  update calendar_review.approvals set accepted=calendar_review.review_fields(calendar_review.inspect(pid_in)) where pid=pid_in;
  if exists(select from i011.r27_watch z where z.pid=p.id and (z.decision is distinct from 'keep' or i011.r27_check(z) is distinct from 'covered')) then raise exception 'Riserve non verificate';end if;
  if exists(select from jsonb_each_text(v->'remaining') x where x.value::int>0) then
   return jsonb_build_object('state','confirmed','id',p.id,'version',p.version);
  end if;
  v:=calendar_review.inspect(pid_in);
 end if;
 select * into strict rec from calendar_review.approvals where pid=pid_in;
 if exists(select from i011.r27_watch z where z.pid=p.id and (z.decision is distinct from 'keep' or i011.r27_check(z) is distinct from 'covered')) then raise exception 'Riserve cambiate';end if;
 if p.state<>'confirmed' or rec.revision<>p.version or rec.actor<>actor or rec.accepted is distinct from calendar_review.review_fields(v)
   or exists(select from jsonb_each_text(v->'remaining') x where x.value::int<>0)
 then raise exception 'Riesame richiesto o ciclo non esaurito';end if;
 if pair then
  for spec in select value from jsonb_array_elements(p.plan->'clients') loop
   select * into strict c from public.clients where id=spec->>'id';
   if c.notes not like '%NEACEA-PACKAGE-LEDGER-V1%' then
    if not (v->'legacy' ? c.id) then raise exception 'Verifica registro assente';end if;
    note:=c.notes||E'\n[NEACEA-PACKAGE-LEDGER-V1]'||calendar_review.ledger(c,spec->'source')::text||'[/NEACEA-PACKAGE-LEDGER-V1]';
    perform public.calendar_audit_write(actor,'owner','calendar',rid,'client',jsonb_build_object('method','PATCH',
       'rows',jsonb_build_array(jsonb_build_object('id',c.id,'notes',note,'updated_at',ts))));
   end if;
  end loop;
  return rinnovi_v2.attiva_posti(actor,p.id,p.version);
 end if;
 select * into strict c from public.clients where id=p.client_ids->>0;
 payload:=calendar_review.single_cycle(c,p,ts);
 perform set_config('neacea.expected_activate',p.id::text,true);
 perform set_config('i011.transition',jsonb_build_object('id',actor,'proposal',p.id,'action','activate','mode','ordinary')::text,true);
 update public.calendar_expected_renewals set state='activated',version=version+1,updated_at=ts where id=p.id;
 perform set_config('i011.transition','',true);
 perform public.calendar_audit_write(actor,'owner','calendar',rid,'client',jsonb_build_object('method','PATCH','rows',jsonb_build_array(payload)));
 perform set_config('neacea.expected_activate','',true);
 for r in select a.* from public.appointments a join public.calendar_expected_renewal_appointments m on a.id=m.appointment_id where m.proposal_id=p.id loop
  note:=regexp_replace(r.notes,'\[RINNOVO-(PREVISTO|CONFERMATO) [^\]]+\]|Rinnovo previsto — da confermare|Rinnovo confermato — in attesa di decorrenza','','g');
  perform public.calendar_audit_write(actor,'owner','calendar',rid,'save',jsonb_build_object(
   'appointment',to_jsonb(r)||jsonb_build_object('notes',note),'expected',to_jsonb(r)));
 end loop;
 perform public.calendar_expected_audit(actor,'activate',p.id,rid);
 return jsonb_build_object('id',p.id,'state','activated','version',p.version+1);
end $$;
create function calendar_review.cards(actor_id text) returns jsonb language plpgsql security definer set search_path='' as $$
declare out_rows jsonb;
begin
 if current_setting('role',true) is distinct from 'service_role' then raise exception 'Server richiesto';end if;
 perform public.calendar_audit_read(actor_id,'{}');
 select coalesce(jsonb_agg(jsonb_build_object(
   'id',p.id,'version',p.version,'state',p.state,'people',p.client_ids,
   'start',p.plan->>'startDate','n',p.plan#>'{clients,0,sessions}',
   'booked',(select count(*) from public.calendar_expected_renewal_appointments m
      join public.appointments a on a.id=m.appointment_id where m.proposal_id=p.id and a.status<>'annullato'),
   'inactive',exists(select from jsonb_array_elements_text(p.client_ids) q
      left join public.clients c on c.id=q.value where c.active is not true or c.stato_abbonamento ~* 'ibern|non\s+rinnova|eliminat'),
   'reviewed',d.pid is not null,'current',coalesce(d.revision=p.version and d.actor=actor_id,false),
   'open',exists(select from public.clients c where p.client_ids ? c.id and c.sessions_remaining>0)
 ) order by p.id),'[]'::jsonb) into out_rows
 from public.calendar_expected_renewals p left join calendar_review.approvals d on d.pid=p.id
 where d.pid is not null or (p.state in ('pending','confirmed') and p.plan->>'serviceId' in ('pt11','pt12')
    and not (p.plan ?| array['individual','future','pendingReplan','deferUntil','choice','openDates','replacements']));
 return out_rows;
end $$;
create function calendar_review.readback(actor_id text, proposal uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.calendar_expected_renewals;
begin
 if current_setting('role',true) is distinct from 'service_role' then raise exception 'Server richiesto';end if;
 perform public.calendar_audit_read(actor_id,'{}');
 select x.* into strict p from public.calendar_expected_renewals x join calendar_review.approvals d on d.pid=x.id
 where x.id=proposal and d.actor=actor_id and x.state='activated' and x.version=d.revision+1;
 return jsonb_build_object('clients',(select jsonb_agg(to_jsonb(c)) from public.clients c where p.client_ids ? c.id),
  'currentBookings',(select coalesce(jsonb_agg(to_jsonb(a)),'[]') from public.appointments a
   join public.calendar_expected_renewal_appointments m on m.appointment_id=a.id where m.proposal_id=p.id and a.status<>'annullato'));
end $$;

revoke all on all functions in schema calendar_review from public, anon, authenticated, service_role;
revoke all on all tables in schema calendar_review from public, anon, authenticated, service_role;
update calendar_review.restore_point set installed_hash=md5(pg_get_functiondef(signature::regprocedure));
create function public.calendar_renewal_review(p_action text, p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor_id text:=p_input->>'actor';
begin
 if current_setting('role',true) is distinct from 'service_role' or nullif(actor_id,'') is null then
  raise exception 'Server e Direzione richiesti';
 end if;
 -- Ogni operazione verifica la Direzione nel database tramite calendar_audit_read.
 case p_action
  when 'cards' then return calendar_review.cards(actor_id);
  when 'readback' then return calendar_review.readback(actor_id,(p_input->>'id')::uuid);
  when 'review' then
   if coalesce(p_input->>'op','') not in ('preview','confirm','activate') then raise exception 'Operazione non valida';end if;
   return calendar_review.review(actor_id,(p_input->>'id')::uuid,(p_input->>'version')::integer,p_input->>'op',p_input->'body');
  else raise exception 'Azione non valida';
 end case;
end $$;
revoke all on function public.calendar_renewal_review(text,jsonb) from public,anon,authenticated;
grant execute on function public.calendar_renewal_review(text,jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
