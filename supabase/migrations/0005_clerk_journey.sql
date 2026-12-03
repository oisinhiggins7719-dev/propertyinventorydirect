-- Clerk journey: accounts at claim time, "keep my area" requests and a log of lifecycle emails.

-- The login account made when a clerk claims an area.
alter table public.applications add column if not exists user_id uuid references auth.users(id) on delete set null;

-- Set when a clerk says they want to keep their area after the free 12 months.
alter table public.listings add column if not exists keep_requested_at timestamptz;

-- One row per lifecycle email sent, so the daily job never sends the same one twice.
create table if not exists public.email_log (
  id bigint generated always as identity primary key,
  listing_id uuid references public.listings(id) on delete cascade,
  kind text not null,
  sent_to text not null,
  sent_at timestamptz not null default now()
);
create unique index if not exists email_log_once on public.email_log (listing_id, kind);
alter table public.email_log enable row level security;
grant all on public.email_log to service_role;
grant usage, select on all sequences in schema public to service_role;
