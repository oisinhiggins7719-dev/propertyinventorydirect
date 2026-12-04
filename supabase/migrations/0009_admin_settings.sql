-- Admin settings, e.g. which notification emails the admin account gets.
create table if not exists public.admin_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.admin_settings enable row level security;
grant all on public.admin_settings to service_role;
