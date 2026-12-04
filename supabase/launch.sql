-- Run once on launch day in the Supabase SQL editor.

-- 1. Carried-over Founding clerks: free year starts today.
update public.listings
   set starts_at = now(), expires_at = now() + interval '365 days'
 where package = 'founding' and application_id is null;

-- 2. Clear test traffic from the build (enquiries, clicks, applications, listings marked as Claude tests).
delete from public.clicks where listing_id in (select id from public.listings where business_name ilike '%(claude)%');
delete from public.enquiries where listing_id in (select id from public.listings where business_name ilike '%(claude)%')
   or message ilike '%claude%' or email ilike '%claude%' or postcode ilike 'test%';
update public.territories set status = 'available', held_until = null, updated_at = now()
 where id in (select territory_id from public.listings where business_name ilike '%(claude)%'
              union select territory_id from public.applications where business_name ilike '%(claude)%');
delete from public.listings where business_name ilike '%(claude)%';
delete from public.applications where business_name ilike '%(claude)%' or contact_name ilike '%(claude)%';
delete from public.clicks where created_at < now();  -- build-time clicks were all testing
delete from public.bookings where created_at < now();  -- every booking so far was a test
delete from public.feature_requests where created_at < now();
delete from public.email_log where kind not like 'welcome%';  -- test reminders, so real ones still go out

-- 3. Check: should list only the real carried-over clerks.
select business_name, territory_id, starts_at::date, expires_at::date from public.listings order by business_name;
