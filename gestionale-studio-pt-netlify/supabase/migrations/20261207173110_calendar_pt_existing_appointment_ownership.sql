-- Authorize existing rows by their stored operator, within the audit RPC's lock.
do $migration$
declare
  definition text := pg_get_functiondef('public.calendar_audit_write(text,text,text,uuid,text,jsonb)'::regprocedure);
  previous text := $old$coalesce(oldrow->>'operator_id',r->>'operator_id')$old$;
  replacement text := $new$(case when oldrow is null then r->>'operator_id' else oldrow->>'operator_id' end)$new$;
begin
  if strpos(definition, previous) = 0 then
    raise exception 'Unexpected calendar appointment ownership check';
  end if;
  execute replace(definition, previous, replacement);
end;
$migration$;
