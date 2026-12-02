# Property Inventory Direct

UK directory of independent, accredited property inventory clerks at propertyinventorydirect.co.uk.
Owner: Oisín (Ebor Property Co, York). Replaces the WordPress site inventoryclerkdirect.co.uk.

## Model
- Clerks claim an exclusive **territory**. Year one is free (Founding package); year two is paid via Stripe.
- A territory is built from postcode districts and holds one or more **town/neighbourhood pages**.
  Every page in a territory shows that territory's clerk.
- Three territory types: rural zone, city/large town, metro district (London boroughs, big-city districts).
- Landlords and agents never pay or register. Enquiries are routed to the clerk and logged.
- Unclaimed town pages stay live: local data, nearest clerks, "request a clerk" form, "claim this area".

## Content rules (non-negotiable)
- Every town page is unique: own H1 wording, own H2/H3 set and order, own title tag and meta description.
- No shared runs of more than ~12 words of body copy between pages. Templates control layout only.
- Pages are written from a per-town data profile (Census tenure, housing type and age, rents, licensing, EPC, local quirks).
- UK English. Plain, practical, clerk's-eye voice.

## Stack
- Astro (static town/county/clerk pages) + server routes on Vercel.
- Supabase: clerk accounts, listings, territories, enquiries, click logs.
- Stripe (later): annual subscriptions.

## Layout
- `data/raw/` source downloads (git-ignored). `data/build/` cleaned data committed.
- `scripts/` data pipeline (build territories, profiles, content checks).
- `src/` the site.

## Build checks
- `npm run build` must pass before pushing.
