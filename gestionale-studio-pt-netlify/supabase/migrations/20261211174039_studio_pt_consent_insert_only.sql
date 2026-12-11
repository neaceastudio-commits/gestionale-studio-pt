-- Apply after the public form has switched from UPSERT to INSERT.
alter table public.consensi_cliente enable row level security;
revoke all on public.consensi_cliente from public, anon, authenticated;
revoke all (id, cliente_id, email, data, created_at, updated_at)
  on public.consensi_cliente from public, anon, authenticated;
grant insert (id, cliente_id, email, data) on public.consensi_cliente to anon;
grant select on public.consensi_cliente to service_role;

drop policy if exists "Consensi cliente inseribili da form pubblico" on public.consensi_cliente;
drop policy if exists "Consensi cliente aggiornabili da form pubblico" on public.consensi_cliente;
drop policy if exists "Consensi cliente leggibili da gestionale" on public.consensi_cliente;

create policy "Invio anonimo nuovo consenso PT"
  on public.consensi_cliente for insert to anon
  with check (
    id ~ '^cons_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    and (cliente_id is null or length(cliente_id) between 1 and 150)
    and length(btrim(email)) between 3 and 320
    and email = data->>'email'
    and jsonb_typeof(data) = 'object'
    and octet_length(data::text) <= 32768
    and data->>'source' = 'consenso-cliente'
    and length(btrim(data->>'nome')) between 1 and 150
    and length(btrim(data->>'cognome')) between 1 and 150
    and length(btrim(data->>'firma')) between 1 and 300
    and data->'consensi' @> '{"salute":true,"attivita":true,"rischio":true,"privacy":true}'::jsonb
    and (
      data->'minorenne' = 'false'::jsonb
      or (
        data->'minorenne' = 'true'::jsonb
        and data->'consensi' @> '{"minore":true}'::jsonb
        and length(btrim(data->>'firma_tutore')) between 1 and 300
        and length(btrim(data->'tutore'->>'nome')) between 1 and 300
        and length(btrim(data->'tutore'->>'rapporto')) between 1 and 150
        and length(btrim(data->'tutore'->>'telefono')) between 1 and 100
      )
    )
  );

notify pgrst, 'reload schema';
