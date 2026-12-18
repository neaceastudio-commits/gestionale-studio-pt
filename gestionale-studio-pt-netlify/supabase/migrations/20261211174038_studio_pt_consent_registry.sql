create table public.studio_pt_paper_consent_events (
  id uuid primary key,
  cliente_id text not null,
  operator_id text not null,
  signed_on date,
  recorded_at timestamptz not null default clock_timestamp()
);

alter table public.studio_pt_paper_consent_events enable row level security;
revoke all on public.studio_pt_paper_consent_events from public, anon, authenticated, service_role;
grant select, insert on public.studio_pt_paper_consent_events to service_role;

create index studio_pt_paper_consent_client_order
  on public.studio_pt_paper_consent_events (cliente_id, recorded_at desc, id desc);

create function public.studio_pt_consent_registry(p_view text)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with clients as materialized (
    select id, nome, cognome, active is distinct from false as active,
           nullif(lower(btrim(email)), '') as email_key,
           lower(btrim(nome)) as first_key, lower(btrim(cognome)) as last_key,
           coalesce(tipo_servizio, '') ~* '(^|[^[:alnum:]])pt([^[:alnum:]]|$)'
             or coalesce(package_types::text, '') ~* '(^|[^[:alnum:]])pt([^[:alnum:]]|$)' as is_pt
    from public.clients
  ),
  online as materialized (
    select id, cliente_id, created_at, data->>'nome' as nome, data->>'cognome' as cognome,
           nullif(lower(btrim(coalesce(nullif(btrim(email),''), data->>'email'))), '') as email_key
    from public.consensi_cliente
    where nullif(btrim(data->>'firma'), '') is not null
  ),
  matches as (
    select o.id, min(c.id) as client_id
    from online o
    join clients c on c.email_key = o.email_key
      and c.first_key = lower(btrim(o.nome)) and c.last_key = lower(btrim(o.cognome))
    group by o.id, o.cliente_id
    having count(*) = 1 and (nullif(o.cliente_id, '') is null or min(c.id) = o.cliente_id)
  ),
  online_latest as (
    select distinct on (m.client_id) m.client_id, o.id, o.created_at
    from matches m join online o on o.id = m.id
    order by m.client_id, o.created_at desc, o.id desc
  ),
  paper_latest as (
    select distinct on (cliente_id) cliente_id, id, signed_on
    from public.studio_pt_paper_consent_events
    order by cliente_id, recorded_at desc, id desc
  ),
  results as (
    select c.id as client_id, c.nome, c.cognome, c.active,
           p.signed_on as paper_date, p.id as paper_event,
           o.id as online_id, o.created_at as online_at
    from clients c
    left join paper_latest p on p.cliente_id = c.id
    left join online_latest o on o.client_id = c.id
    where (c.is_pt or o.id is not null or p.id is not null)
      and case p_view
        when 'pending' then c.active and p.signed_on is null and o.id is null
        when 'online' then o.id is not null
        when 'paper' then p.signed_on is not null
        else false
      end
    union all
    select null, o.nome, o.cognome, null, null, null, o.id, o.created_at
    from online o left join matches m on m.id = o.id
    where p_view = 'review' and m.id is null
  )
  select coalesce(jsonb_agg(to_jsonb(r) order by lower(r.cognome), lower(r.nome), r.online_at desc, r.client_id, r.online_id), '[]'::jsonb)
  from results r;
$$;

create function public.studio_record_pt_paper_consent(
  p_client text, p_operator text, p_request uuid, p_expected uuid, p_signed_on date
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  existing public.studio_pt_paper_consent_events%rowtype;
  latest public.studio_pt_paper_consent_events%rowtype;
begin
  if p_request is null or p_operator is null
    or p_signed_on > (clock_timestamp() at time zone 'Europe/Rome')::date then
    return 'invalid';
  end if;
  perform 1 from public.clients where id = p_client for update;
  if not found then return 'missing'; end if;

  select * into existing from public.studio_pt_paper_consent_events where id = p_request;
  if found then
    return case when existing.cliente_id = p_client and existing.operator_id = p_operator
      and existing.signed_on is not distinct from p_signed_on then 'saved' else 'conflict' end;
  end if;

  select * into latest from public.studio_pt_paper_consent_events
    where cliente_id = p_client order by recorded_at desc, id desc limit 1;
  if latest.id is distinct from p_expected then return 'conflict'; end if;
  if p_signed_on is null and latest.signed_on is null then return 'invalid'; end if;

  insert into public.studio_pt_paper_consent_events (id, cliente_id, operator_id, signed_on)
  values (p_request, p_client, p_operator, p_signed_on);
  return 'saved';
end;
$$;

revoke all on function public.studio_pt_consent_registry(text) from public, anon, authenticated;
revoke all on function public.studio_record_pt_paper_consent(text,text,uuid,uuid,date) from public, anon, authenticated;
grant execute on function public.studio_pt_consent_registry(text) to service_role;
grant execute on function public.studio_record_pt_paper_consent(text,text,uuid,uuid,date) to service_role;

notify pgrst, 'reload schema';
