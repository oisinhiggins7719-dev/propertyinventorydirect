-- Services renamed to the trade's own terms, and a structured price list on each listing.

-- Per-service prices, add-ons and travel / extended-area fees:
-- { "services": { "<service>": { "from": 95, "note": "1-bed unfurnished" } },
--   "addons": [ { "name": "Same-day report", "price": "£25" } ], "travel": "Free within 10 miles of York, then 45p a mile" }
alter table public.listings add column if not exists pricing jsonb not null default '{}'::jsonb;

-- Where the clerk is based and how far they'll travel: { "postcode": "YO32 5UA", "place": "Strensall", "lat": 54.04, "lng": -1.03, "miles": 25 }
alter table public.listings add column if not exists service_area jsonb;

-- Old service names to new ones. "Inventory and check-in" covered both the report and the handover.
create or replace function pg_temp.map_services(s text[]) returns text[] language sql as $$
  select coalesce(array_agg(n order by ord), '{}') from (
    select distinct n, case n when 'Property inventory report' then 1 when 'Check-in inventory' then 2
      when 'Interim inspection' then 3 when 'Check-out report' then 4 when 'Schedule of condition' then 5 else 6 end as ord
    from unnest(s) as old(v)
    cross join lateral unnest(case old.v
      when 'Inventory and check-in' then array['Property inventory report', 'Check-in inventory']
      when 'Check-in only (existing inventory)' then array['Check-in inventory']
      when 'Check-out' then array['Check-out report']
      when 'Mid-term inspection' then array['Interim inspection']
      when 'Inventory make' then array['Property inventory report']
      else array[old.v] end) as m(n)
  ) x
$$;
update public.listings set services = pg_temp.map_services(services);
update public.applications set services = pg_temp.map_services(services);
select business_name, services from public.listings order by business_name limit 5;
