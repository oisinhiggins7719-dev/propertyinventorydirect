-- Open booking requests: a customer asks for a clerk in an area nobody covers yet.
-- They sit in bookings with no listing and status 'open' until an admin assigns them to a clerk.
alter table public.bookings alter column listing_id drop not null;
alter table public.bookings add column if not exists territory_id text;
alter table public.bookings drop constraint if exists bookings_status_check;
alter table public.bookings add constraint bookings_status_check
  check (status in ('open', 'requested', 'proposed', 'confirmed', 'declined', 'cancelled'));
create index if not exists bookings_open on public.bookings (status, created_at desc) where listing_id is null;
