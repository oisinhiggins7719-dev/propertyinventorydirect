-- DBS check a clerk declares on their profile (level and certificate date). No file is published: certificates hold personal details.
alter table public.listings add column if not exists dbs_level text;
alter table public.listings add column if not exists dbs_date date;
