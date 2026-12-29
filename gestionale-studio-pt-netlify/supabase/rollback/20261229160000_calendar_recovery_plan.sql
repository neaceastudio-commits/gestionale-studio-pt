-- Rimuove solo le funzioni del piano. Le operazioni già confermate restano nello storico.
begin;
set local lock_timeout='3s';
drop trigger verify_recovery_dates on public.calendar_expected_renewals;
drop function calendar_review.check_recovery_dates();
drop function public.calendar_recovery_plan(text,text,jsonb,jsonb);
drop function public.calendar_recovery_open(date,time,int,text,uuid);
notify pgrst,'reload schema';
commit;
