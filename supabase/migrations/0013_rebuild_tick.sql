-- Every 10 minutes, ask the site to fire any batched rebuild that's waiting (see rebuildSite in src/lib/server.ts).
-- The endpoint does nothing unless a change is waiting, so it needs no secret.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule('rebuild-tick') where exists (select 1 from cron.job where jobname = 'rebuild-tick');
select cron.schedule('rebuild-tick', '*/10 * * * *',
  $$ select net.http_post(url := 'https://propertyinventorydirect.co.uk/api/rebuild-tick/', body := '{}'::jsonb, headers := '{"Content-Type":"application/json"}'::jsonb) $$);
