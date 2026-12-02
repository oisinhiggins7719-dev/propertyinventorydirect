-- Table access for the API roles. The project was created with "grant API access to new tables" off,
-- so each role gets only what it needs. Row level security still applies to anon and authenticated.
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant select on public.territories, public.listings to anon, authenticated;
grant update on public.listings to authenticated;
grant select on public.enquiries, public.clicks to authenticated;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;
