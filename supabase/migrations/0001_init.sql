-- Property Inventory Direct: initial schema.
-- Every table has row level security on. The website's server routes use the service role key,
-- so public visitors never touch tables directly. Signed-in clerks can read and edit only their own rows.

create extension if not exists pgcrypto;

-- Territory status lives here; the territory map itself is built into the site from data/build.
create table public.territories (
  id text primary key,
  name text not null,
  county text not null,
  status text not null default 'available' check (status in ('available', 'pending', 'taken')),
  held_until timestamptz,                -- pending hold expires if not approved in time
  updated_at timestamptz not null default now()
);

-- A clerk's application to claim a territory. Documents sit in the private "documents" bucket.
create table public.applications (
  id uuid primary key default gen_random_uuid(),
  territory_id text not null references public.territories(id),
  status text not null default 'pending' check (status in ('pending', 'needs_fixing', 'approved', 'rejected', 'expired')),
  contact_name text not null,
  business_name text not null,
  email text not null,
  phone text not null,
  website text,
  accreditation_body text not null,
  accreditation_number text,
  insurance_expiry date not null,
  services text[] not null default '{}',
  bio text,
  doc_insurance text,
  doc_accreditation text,
  doc_sample_report text,
  admin_note text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index on public.applications (status, created_at);

-- A live (or lapsed) clerk listing. One active listing per territory.
create table public.listings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  territory_id text not null references public.territories(id),
  application_id uuid references public.applications(id),
  slug text not null unique,
  status text not null default 'live' check (status in ('live', 'hidden', 'expired')),
  package text not null default 'founding' check (package in ('founding', 'standard', 'founding_rate')),
  business_name text not null,
  contact_name text not null,
  email text not null,
  phone text not null,
  website text,
  booking_url text,
  pricing_url text,
  price_from integer,
  turnaround_hours integer,
  services text[] not null default '{}',
  bio text,
  report_software text,
  accreditation_body text not null,
  accreditation_number text,
  insurance_expiry date not null,
  logo_path text,
  starts_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '365 days'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index one_live_listing_per_territory on public.listings (territory_id) where status = 'live';

-- Landlord and agent enquiries, routed to the listing's clerk or (unclaimed) to nearby clerks and admin.
create table public.enquiries (
  id uuid primary key default gen_random_uuid(),
  place_url text not null,
  territory_id text references public.territories(id),
  listing_id uuid references public.listings(id),
  postcode text not null,
  visit_type text,
  bedrooms text,
  email text not null,
  phone text,
  message text,
  routed_to text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index on public.enquiries (listing_id, created_at);
create index on public.enquiries (territory_id, created_at);

-- Profile clicks: phone, email, website, booking.
create table public.clicks (
  id bigint generated always as identity primary key,
  listing_id uuid not null references public.listings(id) on delete cascade,
  kind text not null check (kind in ('phone', 'email', 'website', 'booking')),
  place_url text,
  created_at timestamptz not null default now()
);
create index on public.clicks (listing_id, created_at);

-- Clerks waiting for a taken territory to reopen.
create table public.waitlist (
  id uuid primary key default gen_random_uuid(),
  territory_id text not null references public.territories(id),
  email text not null,
  name text,
  created_at timestamptz not null default now(),
  unique (territory_id, email)
);

alter table public.territories enable row level security;
alter table public.applications enable row level security;
alter table public.listings enable row level security;
alter table public.enquiries enable row level security;
alter table public.clicks enable row level security;
alter table public.waitlist enable row level security;

-- Anyone may read territory status and live listings (the site shows them publicly anyway).
create policy "public reads territory status" on public.territories for select using (true);
create policy "public reads live listings" on public.listings for select using (status = 'live');

-- Signed-in clerks: their own listing, enquiries and clicks.
create policy "clerk reads own listing" on public.listings for select to authenticated using (user_id = auth.uid());
create policy "clerk updates own listing" on public.listings for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "clerk reads own enquiries" on public.enquiries for select to authenticated
  using (listing_id in (select id from public.listings where user_id = auth.uid()));
create policy "clerk reads own clicks" on public.clicks for select to authenticated
  using (listing_id in (select id from public.listings where user_id = auth.uid()));

-- Clerks cannot change their territory, package, dates or status themselves.
create or replace function public.protect_listing_fields() returns trigger language plpgsql as $$
begin
  if auth.role() = 'authenticated' then
    new.territory_id := old.territory_id;
    new.package := old.package;
    new.status := old.status;
    new.starts_at := old.starts_at;
    new.expires_at := old.expires_at;
    new.user_id := old.user_id;
    new.accreditation_body := old.accreditation_body;
    new.accreditation_number := old.accreditation_number;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger protect_listing_fields before update on public.listings
  for each row execute function public.protect_listing_fields();

-- Private bucket for certificates and sample reports.
insert into storage.buckets (id, name, public) values ('documents', 'documents', false)
  on conflict (id) do nothing;
-- Public bucket for clerk logos.
insert into storage.buckets (id, name, public) values ('logos', 'logos', true)
  on conflict (id) do nothing;
