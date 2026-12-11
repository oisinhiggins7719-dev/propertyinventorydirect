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

## SEO change freeze (8-week rule)
- Any new page structure or SEO strategy runs untouched for at least 8 weeks before it is judged or amended,
  so its long-term effect can be read in Search Console.
- Only exception: a critical failure (pages broken or erroring, accidental noindex/robots block, wrong or
  private data shown, a Search Console manual action, a legal or content-rule breach). Fix those at once.
- Log each change here with its date and earliest review date. Don't propose changes to a frozen area before then.

Current freezes:
- 2026-12-11: claimed town pages (ClerkLocal section, ProfessionalService JSON-LD, varied meta descriptions,
  bio/reviews/add-ons on the clerk's biggest in-radius town). Review no earlier than 2027-02-05.

## Build checks
- `npm run build` must pass before pushing.
