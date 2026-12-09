-- Laboratory candidate, not a production migration. No existing grants are revoked here.
DO $$ BEGIN
 IF current_database() NOT LIKE 'neacea_gsr_lab_%' OR current_setting('neacea.environment',true) IS DISTINCT FROM 'local-test' THEN RAISE EXCEPTION 'NEACEA_LOCAL_LAB_REQUIRED'; END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS neacea_access;
REVOKE ALL ON SCHEMA neacea_access FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA neacea_access TO service_role;
CREATE TABLE neacea_access.consent_receipts (
 id text PRIMARY KEY, payload_hash text NOT NULL, token_hash text NOT NULL,
 notification_state text NOT NULL DEFAULT 'pending' CHECK(notification_state IN ('pending','sending','sent','uncertain')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE neacea_access.consent_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON neacea_access.consent_receipts FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON neacea_access.consent_receipts TO service_role;
CREATE TABLE neacea_access.write_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor_id text NOT NULL, client_id text NOT NULL,
 resource text NOT NULL, operation text NOT NULL, changed_count integer NOT NULL,
 at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE neacea_access.write_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON neacea_access.write_audit FROM PUBLIC,anon,authenticated;
GRANT INSERT ON neacea_access.write_audit TO service_role;
GRANT USAGE ON SEQUENCE neacea_access.write_audit_id_seq TO service_role;
CREATE FUNCTION public.studio_legacy_access(p_actor_id text,p_table text,p_operation text,p_client_id text,p_record_id text,p_rows jsonb,p_expected jsonb,p_selector jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE owner_id text; item jsonb; oldrow record; result jsonb; cnt integer:=0; rowcount integer; roles jsonb;
BEGIN
 IF p_table IS NULL OR p_operation IS NULL OR p_table NOT IN ('carichi_allenamento','dati_fisici','schede_allenamento','visite_allenamento') OR p_operation NOT IN ('read','save','delete','replace_session')
 OR p_client_id IS NULL OR jsonb_typeof(p_expected) IS DISTINCT FROM 'object' OR jsonb_typeof(p_selector) IS DISTINCT FROM 'object' OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(p_rows)>200 THEN RAISE EXCEPTION 'NEACEA_INVALID'; END IF;
 SELECT coalesce(to_jsonb(o)->'system_roles','[]')||coalesce(to_jsonb(o)->'legacy_roles','[]') INTO roles FROM public.operator_effective_roles o WHERE o.operator_id=p_actor_id AND o.active;
 IF roles IS NULL OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(roles) r WHERE lower(r.value) IN ('owner','admin','administrator','amministratore','titolare','super_admin','direzione','pt','personal_trainer','personal trainer')) THEN RAISE EXCEPTION 'NEACEA_FORBIDDEN'; END IF;
 -- Existing PT rule: authenticated PTs can consult clients; only the assigned referent edits.
 SELECT pt_assegnato INTO owner_id FROM public.clients WHERE id=p_client_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NEACEA_FORBIDDEN'; END IF;
 IF p_operation<>'read' AND owner_id IS DISTINCT FROM p_actor_id THEN RAISE EXCEPTION 'NEACEA_FORBIDDEN'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_selector) k WHERE k NOT IN ('esercizio','data','seduta')) OR (p_selector<>'{}' AND (SELECT count(*) FROM jsonb_object_keys(p_selector))<>3) THEN RAISE EXCEPTION 'NEACEA_INVALID'; END IF;
 IF p_operation='replace_session' AND (p_table<>'carichi_allenamento' OR p_selector='{}') THEN RAISE EXCEPTION 'NEACEA_INVALID'; END IF;
 IF p_operation='delete' AND p_record_id IS NULL AND p_selector='{}' THEN RAISE EXCEPTION 'NEACEA_INVALID'; END IF;
 IF p_operation='read' THEN
   EXECUTE format('select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc),''[]''::jsonb) from (select * from public.%I where cliente_id=$1 and ($2 is null or id=$2) order by created_at desc limit 5001) t',p_table) INTO result USING p_client_id,p_record_id;
   IF jsonb_array_length(result)>5000 THEN RAISE EXCEPTION 'NEACEA_INVALID: use paged portal for large history'; END IF;
   RETURN result;
 END IF;
 IF p_operation IN ('delete','replace_session') THEN
   -- A deleted record in the caller's snapshot is also a conflict; do not resurrect it.
   FOR item IN SELECT jsonb_build_object('id',key) FROM jsonb_each(p_expected) LOOP
     EXECUTE format('select count(*) from public.%I where id=$1 and cliente_id=$2 and ($3=''{}''::jsonb or (data->>''esercizio''=$3->>''esercizio'' and data->>''data''=$3->>''data'' and data->>''seduta''=$3->>''seduta''))',p_table) INTO rowcount USING item->>'id',p_client_id,p_selector;
     IF rowcount<>1 THEN RAISE EXCEPTION 'NEACEA_STALE'; END IF;
   END LOOP;
   FOR oldrow IN EXECUTE format('select * from public.%I where cliente_id=$1 and ($2 is null or id=$2) and ($3=''{}''::jsonb or (data->>''esercizio''=$3->>''esercizio'' and data->>''data''=$3->>''data'' and data->>''seduta''=$3->>''seduta'')) for update',p_table) USING p_client_id,p_record_id,p_selector LOOP
     IF oldrow.updated_at IS DISTINCT FROM nullif(p_expected->>oldrow.id,'')::timestamptz THEN RAISE EXCEPTION 'NEACEA_STALE'; END IF;
   END LOOP;
   EXECUTE format('delete from public.%I where cliente_id=$1 and ($2 is null or id=$2) and ($3=''{}''::jsonb or (data->>''esercizio''=$3->>''esercizio'' and data->>''data''=$3->>''data'' and data->>''seduta''=$3->>''seduta''))',p_table) USING p_client_id,p_record_id,p_selector;
   GET DIAGNOSTICS cnt=ROW_COUNT;
 END IF;
 IF p_operation IN ('save','replace_session') THEN
   FOR item IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
     IF jsonb_typeof(item) IS DISTINCT FROM 'object' OR item->>'id' IS NULL OR length(item->>'id') NOT BETWEEN 1 AND 500 OR item->>'cliente_id' IS DISTINCT FROM p_client_id OR jsonb_typeof(item->'data') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'NEACEA_INVALID'; END IF;
     IF p_operation='replace_session' AND EXISTS(SELECT 1 FROM jsonb_each_text(p_selector) f WHERE item->'data'->>f.key IS DISTINCT FROM f.value) THEN RAISE EXCEPTION 'NEACEA_INVALID'; END IF;
     EXECUTE format('select * from public.%I where id=$1 for update',p_table) INTO oldrow USING item->>'id';
     GET DIAGNOSTICS rowcount=ROW_COUNT;
     IF rowcount>0 THEN
       IF oldrow.cliente_id IS DISTINCT FROM p_client_id THEN RAISE EXCEPTION 'NEACEA_FORBIDDEN'; END IF;
       IF oldrow.updated_at IS DISTINCT FROM nullif(p_expected->>(item->>'id'),'')::timestamptz THEN RAISE EXCEPTION 'NEACEA_STALE'; END IF;
     ELSIF p_operation='save' AND p_expected->>(item->>'id') IS NOT NULL THEN RAISE EXCEPTION 'NEACEA_STALE';
     END IF;
     EXECUTE format('insert into public.%I(id,cliente_id,data,updated_at) values($1,$2,$3,clock_timestamp()) on conflict(id) do update set data=excluded.data,updated_at=excluded.updated_at where %I.cliente_id=excluded.cliente_id',p_table,p_table) USING item->>'id',p_client_id,(item->'data')||jsonb_build_object('id',item->>'id','clienteId',p_client_id);
     GET DIAGNOSTICS rowcount=ROW_COUNT;
     IF rowcount<>1 THEN RAISE EXCEPTION 'NEACEA_FORBIDDEN'; END IF;
     cnt:=cnt+1;
   END LOOP;
 END IF;
 INSERT INTO neacea_access.write_audit(actor_id,client_id,resource,operation,changed_count) VALUES(p_actor_id,p_client_id,p_table,p_operation,cnt);
 EXECUTE format('select coalesce(jsonb_agg(to_jsonb(t) order by t.created_at desc),''[]''::jsonb) from (select * from public.%I where cliente_id=$1 order by created_at desc limit 5001) t',p_table) INTO result USING p_client_id;
 IF jsonb_array_length(result)>5000 THEN RAISE EXCEPTION 'NEACEA_INVALID'; END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.studio_legacy_access(text,text,text,text,text,jsonb,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.studio_legacy_access(text,text,text,text,text,jsonb,jsonb,jsonb) TO service_role;
CREATE FUNCTION public.studio_submit_consent(p_id text,p_token_hash text,p_payload_hash text,p_client_id text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE receipt neacea_access.consent_receipts; actual record;
BEGIN
 IF p_id IS NULL OR p_token_hash IS NULL OR p_payload_hash IS NULL OR p_id!~'^cons_[a-f0-9]{32}$' OR p_token_hash!~'^[a-f0-9]{64}$' OR p_payload_hash!~'^[a-f0-9]{64}$' OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'NEACEA_INVALID'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('neacea-consent:'||p_id,0));
 SELECT * INTO receipt FROM neacea_access.consent_receipts WHERE id=p_id;
 IF FOUND THEN
   IF receipt.token_hash<>p_token_hash OR receipt.payload_hash<>p_payload_hash THEN RAISE EXCEPTION 'NEACEA_CONSENT_REPLAY_CONFLICT'; END IF;
   RETURN jsonb_build_object('id',p_id,'created',false,'notification',receipt.notification_state);
 END IF;
 IF EXISTS(SELECT 1 FROM public.consensi_cliente WHERE id=p_id) THEN RAISE EXCEPTION 'NEACEA_CONSENT_REPLAY_CONFLICT'; END IF;
 IF p_client_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.clients WHERE id=p_client_id) THEN RAISE EXCEPTION 'NEACEA_INVALID'; END IF;
 INSERT INTO public.consensi_cliente(id,cliente_id,email,data) VALUES(p_id,p_client_id,p_payload->>'email',p_payload||jsonb_build_object('client_id',p_client_id,'source','consent-gateway-v1','submitted_at',clock_timestamp()));
 INSERT INTO neacea_access.consent_receipts(id,token_hash,payload_hash) VALUES(p_id,p_token_hash,p_payload_hash);
 RETURN jsonb_build_object('id',p_id,'created',true,'notification','pending');
END $$;
REVOKE ALL ON FUNCTION public.studio_submit_consent(text,text,text,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.studio_submit_consent(text,text,text,text,jsonb) TO service_role;
CREATE FUNCTION public.studio_consent_notification(p_id text,p_action text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE n integer;
BEGIN
 IF p_action='claim' THEN UPDATE neacea_access.consent_receipts SET notification_state='sending' WHERE id=p_id AND notification_state='pending';
 ELSIF p_action IN ('sent','uncertain') THEN UPDATE neacea_access.consent_receipts SET notification_state=p_action WHERE id=p_id AND notification_state='sending';
 ELSE RAISE EXCEPTION 'NEACEA_INVALID'; END IF;
 GET DIAGNOSTICS n=ROW_COUNT;RETURN n=1;
END $$;
REVOKE ALL ON FUNCTION public.studio_consent_notification(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.studio_consent_notification(text,text) TO service_role;
