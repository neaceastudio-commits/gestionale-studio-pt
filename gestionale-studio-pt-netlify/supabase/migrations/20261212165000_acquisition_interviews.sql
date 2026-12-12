create table public.acquisition_interviews (
  lead_id text primary key references public.acquisizioni (id) on delete cascade,
  recording_id uuid unique,
  recorded_by text,
  consent_at timestamptz,
  completed_at timestamptz,
  partial boolean not null default false,
  parts jsonb not null default '[]'::jsonb check (jsonb_typeof(parts) = 'array'),
  summary jsonb not null default '{}'::jsonb check (jsonb_typeof(summary) = 'object'),
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  check (
    (recording_id is null and recorded_by is null and consent_at is null and completed_at is null)
    or (recording_id is not null and recorded_by is not null and consent_at is not null)
  )
);

alter table public.acquisition_interviews enable row level security;
revoke all on public.acquisition_interviews from public, anon, authenticated;
grant select, insert, update on public.acquisition_interviews to service_role;
