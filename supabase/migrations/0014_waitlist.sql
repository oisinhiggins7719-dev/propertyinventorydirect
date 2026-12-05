-- Waiting lists: clerks (or contacts added by an admin) who want to hear when a taken area reopens.
alter table public.waitlist add column if not exists business text;
alter table public.waitlist add column if not exists phone text;
alter table public.waitlist add column if not exists source text not null default 'site'; -- 'site' = signed up themselves, 'admin' = added by us
alter table public.waitlist add column if not exists notes text;
alter table public.waitlist add column if not exists notified_at timestamptz;
alter table public.waitlist enable row level security; -- service role only
create index if not exists waitlist_territory on public.waitlist (territory_id);
