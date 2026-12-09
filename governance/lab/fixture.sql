-- Synthetic data only. This file must never be applied to a hosted database.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE TABLE clients(id text PRIMARY KEY,pt_assegnato text,nome text,cognome text,email text,active boolean DEFAULT true,notes text DEFAULT '');
CREATE TABLE operators(id text PRIMARY KEY,nome text,cognome text,email text,roles text[],active boolean DEFAULT true,portal_access_enabled boolean DEFAULT true,portal_access_version integer DEFAULT 1,color text,nascita date);
CREATE VIEW operator_effective_roles AS SELECT id operator_id,nome,cognome,email,roles system_roles,ARRAY[]::text[] legacy_roles,active FROM operators;
CREATE TABLE trainer_client_assignments(id text,trainer_id text,client_id text,active boolean);
CREATE TABLE appointments(id text,operator_id text,client_ids text[]);
CREATE TABLE acquisizioni(id text,nome text,cognome text,email text,telefono text,data_acquisizione date,created_by_operator_id text);
INSERT INTO operators(id,nome,cognome,email,roles) VALUES ('lab-owner','Direzione','Simulata','owner@example.test',ARRAY['owner']),('lab-pt','PT','Simulato','pt@example.test',ARRAY['pt']);
INSERT INTO clients VALUES ('lab-client','lab-owner','Cliente','Sintetico','client@example.test',true,'');
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['carichi_allenamento','dati_fisici','schede_allenamento','visite_allenamento','consensi_cliente'] LOOP
  EXECUTE format('CREATE TABLE %I(id text PRIMARY KEY,cliente_id text,data jsonb NOT NULL DEFAULT ''{}'',created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now())',t);
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 END LOOP;
END $$;
ALTER TABLE consensi_cliente ADD COLUMN email text;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO service_role;
INSERT INTO visite_allenamento(id,cliente_id,data) VALUES ('lab-visit','lab-client','{"id":"lab-visit","clienteId":"lab-client","data":"2026-12-09","peso":"70","note":"Visita sintetica"}');
