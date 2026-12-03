-- Reviews of clerks by landlords, agents and tenants.
-- A review counts only once the reviewer confirms their email and an admin approves it.
create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id) on delete cascade,
  rating integer not null check (rating between 1 and 5),
  body text not null,
  reviewer_name text not null,
  reviewer_type text not null default 'landlord' check (reviewer_type in ('landlord', 'letting agent', 'tenant', 'other')),
  reviewer_email text not null,
  town text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  email_confirmed boolean not null default false,
  confirm_token uuid not null default gen_random_uuid(),
  clerk_reply text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists reviews_listing on public.reviews (listing_id, status);
create unique index if not exists one_review_per_email on public.reviews (listing_id, lower(reviewer_email));
alter table public.reviews enable row level security;
grant all on public.reviews to service_role;

-- What the public site may read: approved reviews, without the reviewer's email.
create or replace view public.public_reviews as
  select id, listing_id, rating, body, reviewer_name, reviewer_type, town, clerk_reply, created_at
  from public.reviews where status = 'approved';
grant select on public.public_reviews to anon, authenticated;
