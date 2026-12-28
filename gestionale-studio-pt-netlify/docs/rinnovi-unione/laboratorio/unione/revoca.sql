-- Solo banco PostgreSQL isolato. Nessuna migrazione di produzione.
begin;
create table i011.pre77(identita regprocedure primary key, precedente text not null, installata text);
revoke all on i011.pre77 from public,anon,authenticated,service_role;
insert into i011.pre77 select oid,pg_get_functiondef(oid) from pg_proc where oid in ('public.calendar_expected_renewal(text,text,jsonb)'::regprocedure,'public.calendar_expected_client_guard()'::regprocedure);

create table i011.revoca_eventi(
 operazione uuid not null, fase text not null check(fase in ('decisione','convalida')),
 proposta uuid not null, versione integer not null, operatore text not null,
 istante timestamptz not null default clock_timestamp(), impronta bytea not null,
 lezioni int not null check(lezioni=77), prima text not null, esito text not null,
 primary key(operazione,fase)
);
revoke all on i011.revoca_eventi from public,anon,authenticated,service_role;
-- Solo replica. Una vecchia posizione può essere considerata chiusa soltanto per l'aderente ritirato.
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
update i011.pre77 set installata=pg_get_functiondef(identita);
commit;
