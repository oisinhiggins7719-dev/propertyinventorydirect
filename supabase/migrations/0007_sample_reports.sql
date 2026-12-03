-- Sample reports clerks publish on their profile (PDFs, shown in a viewer).
-- [{ "path": "<user id>/<file>.pdf", "url": "https://…", "title": "2-bed flat check-in", "bytes": 1234567 }]
alter table public.listings add column if not exists samples jsonb not null default '[]'::jsonb;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('samples', 'samples', true, 20971520, array['application/pdf'])
on conflict (id) do update set public = true, file_size_limit = 20971520, allowed_mime_types = array['application/pdf'];

-- Bookings: landlords and agents can book a clerk on the site, through the clerk's own booking link, or either.
alter table public.listings add column if not exists booking_mode text not null default 'site'
  check (booking_mode in ('site', 'own', 'both'));

-- Modelled on Ebor's Booking Request v.2: who's booking, the property and access, the visit (with fields that
-- depend on the service), pricing confirmation and terms. The full answers sit in "details"; the columns are for lists and emails.
create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id) on delete cascade,
  service text not null,
  key_date date,
  customer_type text,
  name text not null,
  company text,
  email text not null,
  phone text not null,
  address text not null,
  postcode text,
  bedrooms text,
  pricing_choice text,
  details jsonb not null default '{}'::jsonb,
  page_url text,
  status text not null default 'requested' check (status in ('requested', 'confirmed', 'declined', 'cancelled')),
  clerk_note text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists bookings_listing on public.bookings (listing_id, created_at desc);
alter table public.bookings enable row level security;
grant all on public.bookings to service_role;

-- A clerk's own terms (optional), linked from the booking form beside the site's.
alter table public.listings add column if not exists terms_url text;

-- Booking conversation by email: each side gets a private link to accept, decline, suggest another date or reply.
alter table public.bookings add column if not exists clerk_token uuid not null default gen_random_uuid();
alter table public.bookings add column if not exists client_token uuid not null default gen_random_uuid();
alter table public.bookings add column if not exists proposed_date date;
alter table public.bookings add column if not exists thread jsonb not null default '[]'::jsonb;
alter table public.bookings drop constraint if exists bookings_status_check;
alter table public.bookings add constraint bookings_status_check check (status in ('requested', 'proposed', 'confirmed', 'declined', 'cancelled'));
create unique index if not exists bookings_clerk_token on public.bookings (clerk_token);
create unique index if not exists bookings_client_token on public.bookings (client_token);

-- The finished report, sent through the booking: an uploaded PDF (private bucket) or a link to the clerk's software.
alter table public.bookings add column if not exists report_path text;
alter table public.bookings add column if not exists report_url text;
alter table public.bookings add column if not exists report_sent_at timestamptz;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('reports', 'reports', false, 52428800, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 52428800, allowed_mime_types = array['application/pdf'];

-- A photo of the clerk themselves: people are letting them into their homes, so a face builds trust.
alter table public.listings add column if not exists photo_url text;

-- No vetting: clerks publish their own evidence for landlords and agents to judge.
alter table public.listings add column if not exists insurance_url text;
alter table public.listings add column if not exists accreditation_url text;
update storage.buckets set allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] where id = 'samples';
-- Reviews publish once the reviewer confirms their email (admin can still remove them).
