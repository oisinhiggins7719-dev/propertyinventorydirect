-- Clerk prospects for direct outreach from your own mailbox (never sent through Brevo).
create table if not exists public.prospects (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text,
  business text,
  phone text,
  source text,                                   -- 'Google Maps', 'AIIC', 'Your tracker'
  territory_ids text[] not null default '{}',   -- open areas near them, nearest first
  status text not null default 'active',         -- active | do_not_contact | joined
  notes text,
  created_at timestamptz not null default now()
);
create index if not exists prospects_territories on public.prospects using gin (territory_ids);
alter table public.prospects enable row level security; -- service role only

-- Each outreach email you send (marked from admin), so nobody is emailed twice about the same area.
create table if not exists public.prospect_log (
  id bigint generated always as identity primary key,
  prospect_id uuid not null references public.prospects(id) on delete cascade,
  territory_id text not null,
  sent_at timestamptz not null default now()
);
create index if not exists prospect_log_prospect on public.prospect_log (prospect_id);
alter table public.prospect_log enable row level security;

-- When an area last went back to available (set when a clerk leaves, is rejected or a hold lapses).
alter table public.territories add column if not exists released_at timestamptz;
