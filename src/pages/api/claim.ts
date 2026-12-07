import type { APIRoute } from 'astro';
import { json, clean, isEmail, safe, siteFrom } from '../../lib/server';
import { claimArea } from '../../lib/claimArea';

export const prerender = false;

// A clerk claims an area. There's no vetting: the listing goes live straight away, and the clerk adds their own
// evidence (sample reports, insurance, accreditation) for landlords and agents to judge for themselves.
export const POST: APIRoute = safe(async ({ request }) => {
  const f = await request.formData();
  // Bot trap. Never fake success here: a clerk told 'it's yours' with nothing saved can't tell anything went wrong.
  if (clean(f.get('hp_zx'))) return json({ ok: false, error: 'Something went wrong. Please refresh the page and try again.' }, 400);

  const territoryId = clean(f.get('territory'), 120);
  const c = {
    contact_name: clean(f.get('contact_name'), 120),
    business_name: clean(f.get('business_name'), 160),
    email: clean(f.get('email'), 200).toLowerCase(),
    phone: clean(f.get('phone'), 40),
    website: clean(f.get('website'), 200) || null,
    accreditation_body: clean(f.get('accreditation_body'), 80) || null,
    accreditation_number: clean(f.get('accreditation_number'), 80) || null,
    price_from: Number(clean(f.get('price_from'), 6)) || null,
    services: f.getAll('services').map((s) => clean(s, 60)).filter(Boolean),
    bio: clean(f.get('bio'), 3000) || null,
  };
  const missing = Object.entries({ area: territoryId, 'your name': c.contact_name, 'business name': c.business_name, phone: c.phone })
    .filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) return json({ ok: false, error: `Please fill in: ${missing.join(', ')}.` }, 400);
  if (!isEmail(c.email)) return json({ ok: false, error: 'Please enter a valid email address.' }, 400);
  if (c.website && !/^https?:\/\//.test(c.website)) c.website = `https://${c.website}`;
  if (f.get('terms') !== 'on') return json({ ok: false, error: 'Please accept the clerk terms.' }, 400);

  const out = await claimArea(siteFrom(request), territoryId, c);
  return out.ok ? json({ ok: true, territory: out.territory, live: true }) : json(out, out.status);
});
