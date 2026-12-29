-- Ripristino tecnico dopo il ritorno alla build precedente. Nessuna cancellazione dello storico.
begin;
set local lock_timeout='3s';
lock table calendar_review.approvals in access exclusive mode;
do $$
declare item record;
begin
 if exists(select from calendar_review.approvals) then
  raise exception 'Decisioni già registrate. Richiesta riconciliazione prima del rientro.';
 end if;
 if (select count(*) from calendar_review.restore_point)<>2 then raise exception 'Ripristino incompleto';end if;
 for item in select * from calendar_review.restore_point loop
  if md5(pg_get_functiondef(item.signature::regprocedure)) is distinct from item.installed_hash then
   raise exception 'Funzione modificata dopo il rilascio';
  end if;
  execute item.previous_definition;
 end loop;
end $$;
drop function public.calendar_renewal_review(text,jsonb);
alter schema calendar_review rename to calendar_review_reverted_20261229;
notify pgrst, 'reload schema';
commit;
