-- Restore the previous application first. Already activated cycles stay intact.
begin;
drop function public.calendar_renewal_keep_bookings(text,jsonb);
commit;
