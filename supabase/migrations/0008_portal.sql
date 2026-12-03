-- Clerk portal: a media slot (video/article) and a "What's new" list (added / coming up),
-- plus feature requests from clerks and a log of admin broadcast emails.
create table if not exists public.portal_posts (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('media', 'added', 'coming')),
  title text not null,
  body text,
  media_url text,
  link_url text,
  published boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.feature_requests (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  business_name text,
  body text not null,
  created_at timestamptz not null default now()
);
create table if not exists public.broadcasts (
  id uuid primary key default gen_random_uuid(),
  subject text not null,
  body text not null,
  filter text,
  recipients int not null default 0,
  sent_at timestamptz not null default now()
);
alter table public.portal_posts enable row level security;
alter table public.feature_requests enable row level security;
alter table public.broadcasts enable row level security;
grant all on public.portal_posts, public.feature_requests, public.broadcasts to service_role;

-- Google Business Profile: the clerk's link, and the matched Google place (filled in when a Places API key is set).
alter table public.listings add column if not exists google_url text;
alter table public.listings add column if not exists google_place_id text;
alter table public.listings add column if not exists google_place_label text;
