-- Only the gateway can pass the dedicated, reviewed individual path.
BEGIN;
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
COMMIT;
