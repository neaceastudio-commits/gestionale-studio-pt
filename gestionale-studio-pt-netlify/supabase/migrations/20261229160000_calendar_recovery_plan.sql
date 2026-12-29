-- Piano di recupero per il Calendario. Richiede il riesame 20261229140000.
-- Il calcolo e la verifica sono aggiuntivi. Nessuna riscrittura di righe durante l'installazione.
begin;
set local lock_timeout='3s';

-- Controlli su schemi privati. Il servizio non riceve accesso alle tabelle.
create function public.calendar_recovery_open(d date, t time, mins int, trainer text, pid uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select current_setting('role',true)='service_role'
   and not calendar_review.holiday(d)
   and not exists(select from i011.closed_day h where h.day=d)
   and not exists(select from i011.closed_interval h where h.day=d and (h.trainer is null or h.trainer=$4)
     and h.lo<extract(epoch from t)/60+mins and h.hi>extract(epoch from t)/60)
   and not exists(select from calendar_review.approvals a where a.pid=$5)
   and not exists(select from i011.r27_watch w where w.pid=$5 and w.decision is distinct from 'keep')
$$;
revoke all on function public.calendar_recovery_open(date,time,int,text,uuid) from public,anon,authenticated;
grant execute on function public.calendar_recovery_open(date,time,int,text,uuid) to service_role;

-- i011_guard registra per i vecchi piani la differenza tra le due agende.
-- Consuma solo la modifica di date già mostrata e confermata dalla Direzione.
-- Adesione e attivazione del pacchetto restano operazioni distinte.
create function calendar_review.check_recovery_dates() returns trigger
language plpgsql security definer set search_path='' as $$
declare
 step jsonb:=nullif(current_setting('i011.transition',true),'')::jsonb;
 w i011.r27_watch;
 fp text;
begin
 if step->>'recovery' is null or not (new.plan ? 'pendingReplan') then return new;end if;
 if current_setting('role',true) is distinct from 'service_role' or step->>'action' is distinct from 'replanned'
   or step->>'proposal' is distinct from old.id::text or new.state<>'pending' or old.state<>'pending'
   or new.version<>old.version+1 or old.plan ? 'pendingReplan' or new.plan-'pendingReplan' is distinct from old.plan
   or old.client_ids is distinct from new.client_ids or jsonb_array_length(old.client_ids)<>1
   or not exists(select from public.appointments a join public.appointments r on r.id='recovery_'||md5(a.id)
     where a.id=step->>'recovery' and a.status='annullato' and r.status='prenotato' and r.client_ids=new.client_ids
       and a.client_ids=r.client_ids and r.date<(new.plan->>'startDate')::date)
   then raise exception 'Riprogrammazione non verificata';end if;
 perform public.calendar_audit_read(step->>'id','{}');
 select * into strict w from i011.r27_watch where cid=new.client_ids->>0 and pid=old.id for update;
 select md5(string_agg(concat_ws(':',t.id,t.date,t.start_time,t.duration_min,t.operator_id),',' order by t.id)) into fp
 from public.appointments t join public.calendar_expected_renewal_appointments m on m.appointment_id=t.id
 where m.proposal_id=old.id and t.status='prenotato';
 if w.decision is distinct from 'keep' or w.baseline is null or w.baseline is distinct from step->>'before'
   or w.baseline is distinct from new.plan#>>'{pendingReplan,before}'
   or fp is null or fp is distinct from new.plan#>>'{pendingReplan,after}' or fp is distinct from step->>'after'
   then raise exception 'Date diverse da quelle confermate';end if;
 w.baseline:=fp;
 if i011.r27_check(w) is distinct from 'covered' then raise exception 'Verificare prenotazioni e saldo dopo il recupero';end if;
 update i011.r27_watch as dest set baseline=fp where dest.cid=w.cid and dest.pid=w.pid;
 perform calendar_review.inspect(old.id);
 new.plan:=new.plan-'pendingReplan';
 return new;
end $$;
revoke all on function calendar_review.check_recovery_dates() from public,anon,authenticated,service_role;
create trigger verify_recovery_dates before update of version on public.calendar_expected_renewals
 for each row when (new.state='pending' and new.plan ? 'pendingReplan')
 execute function calendar_review.check_recovery_dates();

-- Riusa esattamente il calcolo autorizzato del recupero, fermandosi prima
-- della prima scrittura. Se cambia la routine di base l'installazione si ferma.
do $install$
declare
 base regprocedure:='public.calendar_cancel_and_recover(text,text,uuid,jsonb)'::regprocedure;
 prefix text;
begin
 if md5(pg_get_functiondef(base))<>'69b513feb2d6192d67ad2161564aa699' then
   raise exception 'Definizione di recupero cambiata. Verificare il calcolo prima di installare.';
 end if;
 select split_part(prosrc,'cancelled:=public.calendar_audit_write',1) into strict prefix from pg_proc where oid=base;
 prefix:=replace(prefix,'lock table public.appointments,public.clients,public.calendar_expected_renewals in share row exclusive mode;',
   'if p_confirmation is not null then
     lock table public.appointments,public.clients,public.calendar_expected_renewals in share row exclusive mode;
     lock table public.calendar_expected_renewal_appointments,public.calendar_expected_renewal_clients in share row exclusive mode;
    end if;');
 execute $head$
 create function public.calendar_recovery_plan(p_actor_id text,p_actor_role text,p_expected jsonb,p_confirmation jsonb)
 returns jsonb language plpgsql set search_path='' as $body$
 $head$ || prefix || $tail$
 end if;
 -- Una risposta persa rilegge l'operazione senza ricalcolare una seconda traslazione.
 if replacement is not null then
   if p_confirmation is null then
     return jsonb_build_object('existing',true,'date',replacement->'date','time',replacement->'start_time','moves','[]'::jsonb);
   end if;
   return public.calendar_cancel_and_recover(p_actor_id,p_actor_role,gen_random_uuid(),p_expected);
 end if;
 declare
   successor public.calendar_expected_renewals; item jsonb; dest jsonb; payload jsonb;
   rows_before jsonb; moves jsonb:='[]'; plan_out jsonb; receipt jsonb;
   first_new date; last_new date; last_time time; count_rows int; j int;
   fp_before text; fp_after text; new_notes text; meta jsonb; member jsonb; old_plan jsonb; request_id uuid:=gen_random_uuid();
 begin
   if not public.calendar_recovery_open(cursor_day,slot_time,(original->>'duration_min')::int,trainer,null)
     then raise exception 'Studio chiuso nella fascia del recupero. Verificare la data.';end if;
   if recovery_proposal_id is null then
     for proposal in
       select r.* from public.calendar_expected_renewals r where r.state in ('pending','confirmed')
       and exists(select from public.calendar_expected_renewal_appointments m join public.appointments x on x.id=m.appointment_id
         where m.proposal_id=r.id and x.status='prenotato' and x.date<=cursor_day
         and exists(select from jsonb_array_elements_text(original->'client_ids') z where x.client_ids ? z.value))
     loop
       if successor.id is not null then raise exception 'Più rinnovi da verificare';end if;
       if p_actor_role is distinct from 'owner' then raise exception using errcode='42501',message='Solo la Direzione può spostare il rinnovo';end if;
       successor:=proposal;
     end loop;
   end if;

   if successor.id is not null then
     old_plan:=to_jsonb(successor);
     if successor.client_ids is distinct from original->'client_ids' or successor.plan->>'serviceId' is distinct from original->>'service_id'
       or successor.plan ?| array['future','individual','openDates','periods','renewalHours','pendingReplan','deferUntil','replacements']
       or exists(select from jsonb_array_elements(successor.plan->'slots') s where s->>'operatorId' is distinct from trainer)
       or exists(select from jsonb_array_elements(successor.plan->'slots') s group by s->>'day' having count(*)>1)
       or coalesce(successor.plan->>'issue','')<>'' or jsonb_array_length(successor.plan->'clients') is distinct from count_ids
       then raise exception 'Verificare il piano del rinnovo prima di spostarlo';end if;
     select jsonb_agg(to_jsonb(x) order by x.date,x.start_time,x.id),count(*) into rows_before,count_rows
       from public.calendar_expected_renewal_appointments m join public.appointments x on x.id=m.appointment_id
       where m.proposal_id=successor.id and x.status<>'annullato';
     if count_rows not between 2 and 100 or (rows_before->1->>'date')::date<=cursor_day
       or (rows_before->0->>'date')::date<(now() at time zone 'Europe/Rome')::date
       or (select count(distinct x->>'date') from jsonb_array_elements(rows_before) x)<>count_rows
       then raise exception 'Verificare le prenotazioni del rinnovo prima di spostarle';end if;
     for spec in select value from jsonb_array_elements(successor.plan->'clients') loop
       cid:=spec->>'id';
       select to_jsonb(x) into strict c from public.clients x where x.id=cid;
       if (spec->>'sessions')::int is distinct from count_rows or spec->'source' is distinct from public.calendar_pt_current_link(c)
          or not (successor.client_ids ? cid)
          or not exists(select from public.calendar_expected_renewal_clients l where l.proposal_id=successor.id
            and l.client_id=cid and l.retired_at is null and l.source_key=concat(spec#>>'{source,cycleId}','|',spec#>>'{source,start}'))
         then raise exception 'Ciclo o collegamento del rinnovo cambiato';end if;
     end loop;

     -- Conserva le fasce già riservate. Aggiunge in coda una sola fascia
     -- del piano già usata e verificata. Non deduce orari dal calendario altrui.
     for item in select value from jsonb_array_elements(rows_before) loop
       if item->>'status' is distinct from 'prenotato' or item->'client_ids' is distinct from successor.client_ids
          or item->>'operator_id' is distinct from trainer or item->>'service_id' is distinct from original->>'service_id'
          or not exists(select from jsonb_array_elements(successor.plan->'slots') s
             where (s->>'day')::int=extract(dow from (item->>'date')::date) and (s->>'time')::time=(item->>'start_time')::time
             and (s->>'duration')::int=(item->>'duration_min')::int)
          then raise exception 'Verificare storico, trainer e orari del rinnovo';end if;
       for spec in select value from jsonb_array_elements(successor.plan->'clients') loop
         member:=public.calendar_pt_session(item)->'participants'->(spec->>'id');
         if member->>'cycleId' is distinct from spec->>'cycleId' or member->>'start' is distinct from successor.plan->>'startDate'
            or member->>'status' is distinct from 'prenotato' then raise exception 'Collegamento seduta non valido';end if;
       end loop;
     end loop;
     select md5(string_agg(concat_ws(':',x->>'id',x->>'date',x->>'start_time',x->>'duration_min',x->>'operator_id'),',' order by x->>'id'))
       into fp_before from jsonb_array_elements(rows_before) x;
     first_new:=(rows_before->1->>'date')::date;
     last_new:=(rows_before->-1->>'date')::date;
     for step in 1..35 loop
       last_new:=last_new+1;
       select s into slot from jsonb_array_elements(successor.plan->'slots') s
         where (s->>'day')::int=extract(dow from last_new) and
           (not (successor.plan ? 'choice') or successor.plan->'choice' @> jsonb_build_array((s->>'day')::int))
           and exists(select from jsonb_array_elements(rows_before) x where extract(dow from (x->>'date')::date)=extract(dow from last_new)
             and (x->>'start_time')::time=(s->>'time')::time);
       if slot is not null and public.calendar_recovery_open(last_new,(slot->>'time')::time,(slot->>'duration')::int,trainer,successor.id)
         then last_time:=(slot->>'time')::time;exit;end if;
     end loop;
     if last_time is null then raise exception 'Nessuna fascia finale disponibile per il rinnovo';end if;
     for j in 0..count_rows-1 loop
       item:=rows_before->j;
       dest:=coalesce(rows_before->(j+1),jsonb_build_object('date',last_new,'start_time',last_time,'duration_min',slot->'duration'));
       if dest->'duration_min' is distinct from item->'duration_min'
         or not public.calendar_recovery_open((dest->>'date')::date,(dest->>'start_time')::time,(item->>'duration_min')::int,trainer,successor.id)
         then raise exception 'Fascia non disponibile o rinnovo da riesaminare';end if;
       moves:=moves||jsonb_build_array(jsonb_build_object('id',item->'id','from',item->'date','fromTime',item->'start_time',
         'date',dest->'date','time',dest->'start_time'));
     end loop;
     select md5(string_agg(concat_ws(':',x->>'id',m->>'date',m->>'time',x->>'duration_min',x->>'operator_id'),',' order by x->>'id'))
       into fp_after from jsonb_array_elements(rows_before) x join jsonb_array_elements(moves) m on x->>'id'=m->>'id';
   end if;
   receipt:=jsonb_build_object('source',original->'id','date',cursor_day,'time',slot_time,'moves',moves,
     'stamp',encode(sha256(convert_to(jsonb_build_array(p_actor_id,p_actor_role,original,trainer,old_plan,rows_before)::text,'UTF8')),'hex'));
   if p_confirmation is null then return receipt;end if;
   if receipt is distinct from p_confirmation then raise exception 'Agenda cambiata. Riapri l’anteprima del recupero.';end if;

   if successor.id is not null then
     update public.calendar_expected_renewals set plan=jsonb_set(plan,'{startDate}',to_jsonb(first_new)) where id=successor.id;
     perform set_config('neacea.expected_edit',successor.id::text,true);
     -- Libera ciascuna fascia dall'ultima alla prima. I trigger di capienza restano attivi.
     for j in reverse (count_rows-1)..0 loop
       item:=rows_before->j;
       meta:=public.calendar_pt_session(item);
       for cid in select jsonb_array_elements_text(successor.client_ids) loop
         meta:=jsonb_set(meta,array['participants',cid,'start'],to_jsonb(first_new));
       end loop;
       new_notes:=regexp_replace(item->>'notes','\[NEACEA-PT-SESSION-V1\][\s\S]*?\[/NEACEA-PT-SESSION-V1\]','','g');
       payload:=item||jsonb_build_object('date',moves->j->'date','start_time',moves->j->'time',
          'notes',new_notes||E'\n[NEACEA-PT-SESSION-V1]'||meta::text||'[/NEACEA-PT-SESSION-V1]');
       perform public.calendar_audit_write(p_actor_id,p_actor_role,'calendar',request_id,'save',
          jsonb_build_object('expected',item,'appointment',payload));
     end loop;
     perform set_config('neacea.expected_edit','',true);
   end if;
   result:=public.calendar_cancel_and_recover(p_actor_id,p_actor_role,request_id,p_expected);
   if successor.id is not null then
     perform set_config('i011.transition',jsonb_build_object('id',p_actor_id,'proposal',successor.id,'action','replanned',
       'recovery',original->>'id','before',fp_before,'after',fp_after)::text,true);
     update public.calendar_expected_renewals set version=version+1,updated_at=clock_timestamp()
       where id=successor.id returning to_jsonb(calendar_expected_renewals) into plan_out;
     perform set_config('i011.transition','',true);
     perform public.calendar_expected_audit(p_actor_id,'edit',successor.id,request_id);
     insert into public.calendar_sequence_events(actor_id,proposal_id,before_data,after_data)
       values(p_actor_id,successor.id,old_plan,plan_out);
   end if;
   if result#>>'{recovery,date}' is distinct from cursor_day::text
      or (result#>>'{recovery,start_time}')::time is distinct from slot_time
      or exists(select from jsonb_array_elements(moves) m where not exists(
        select from public.appointments a where a.id=m->>'id' and a.date=(m->>'date')::date and a.start_time=(m->>'time')::time
         and a.operator_id=trainer and a.status='prenotato' and a.client_ids=successor.client_ids))
     then raise exception 'Il risultato non coincide con l’anteprima. Operazione annullata.';end if;
   return result;
 end;
end $body$
$tail$;
end $install$;
revoke all on function public.calendar_recovery_plan(text,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.calendar_recovery_plan(text,text,jsonb,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
