import type { APIRoute } from 'astro';
import { supabaseAdmin, sendEmail, adminEmail, esc, json, clean, isEmail, safe, siteFrom } from '../../lib/server';
import { emails, ensureUser, loginLink } from '../../lib/emails';

export const prerender = false;

const MAX_FILE = 10 * 1024 * 1024;
const OK_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const HOLD_DAYS = 7;

// A clerk applies to claim a territory. The territory is held while the application is checked.
export const POST: APIRoute = safe(async ({ request }) => {
  const f = await request.formData();
  if (clean(f.get('website_hp'))) return json({ ok: true });

  const territoryId = clean(f.get('territory'), 120);
  const app = {
    territory_id: territoryId,
    contact_name: clean(f.get('contact_name'), 120),
    business_name: clean(f.get('business_name'), 160),
    email: clean(f.get('email'), 200).toLowerCase(),
    phone: clean(f.get('phone'), 40),
    website: clean(f.get('website'), 200) || null,
    accreditation_body: clean(f.get('accreditation_body'), 80) || null,
    price_from: Number(clean(f.get('price_from'), 6)) || null,
    pricing_url: clean(f.get('pricing_url'), 300) || null,
    accreditation_number: clean(f.get('accreditation_number'), 80) || null,
    insurance_expiry: clean(f.get('insurance_expiry'), 10),
    services: f.getAll('services').map((s) => clean(s, 60)).filter(Boolean),
    bio: clean(f.get('bio'), 3000) || null,
  };
  const missing = Object.entries({
    territory: app.territory_id, 'your name': app.contact_name, 'business name': app.business_name,
    phone: app.phone, 'starting price': app.price_from, 'insurance expiry date': app.insurance_expiry,
  }).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) return json({ ok: false, error: `Please fill in: ${missing.join(', ')}.` }, 400);
  if (!isEmail(app.email)) return json({ ok: false, error: 'Please enter a valid email address.' }, 400);
  if (new Date(app.insurance_expiry) < new Date()) return json({ ok: false, error: 'Your insurance expiry date is in the past.' }, 400);
  if (f.get('terms') !== 'on') return json({ ok: false, error: 'Please accept the clerk terms.' }, 400);

  const files = { doc_insurance: f.get('doc_insurance'), doc_accreditation: f.get('doc_accreditation'), doc_sample_report: f.get('doc_sample_report'), doc_price_list: f.get('doc_price_list') };
  for (const [k, v] of Object.entries(files)) {
    if (!(v instanceof File) || v.size === 0) {
      if (k === 'doc_accreditation' || k === 'doc_price_list') continue; // optional
      return json({ ok: false, error: `Please upload your ${k === 'doc_insurance' ? 'insurance certificate' : 'sample report'}.` }, 400);
    }
    if (v.size > MAX_FILE) return json({ ok: false, error: 'Each file must be under 10 MB.' }, 400);
    if (!OK_TYPES.includes(v.type)) return json({ ok: false, error: 'Files must be PDF, JPG, PNG or WebP.' }, 400);
  }

  const db = supabaseAdmin();
  const { data: terr } = await db.from('territories').select('id, name, status, held_until').eq('id', territoryId).maybeSingle();
  if (!terr) return json({ ok: false, error: 'That area was not found.' }, 400);
  const holdLapsed = terr.status === 'pending' && terr.held_until && new Date(terr.held_until) < new Date();
  if (terr.status !== 'available' && !holdLapsed) {
    return json({ ok: false, taken: true, error: `${terr.name} has already been claimed. Join the waiting list and we'll email you if it reopens.` }, 409);
  }

  // Hold the territory first, guarding against two claims at once.
  const until = new Date(Date.now() + HOLD_DAYS * 864e5).toISOString();
  const { data: held } = await db.from('territories')
    .update({ status: 'pending', held_until: until, updated_at: new Date().toISOString() })
    .eq('id', territoryId).eq('status', terr.status).select('id');
  if (!held?.length) return json({ ok: false, taken: true, error: `${terr.name} was just claimed by someone else.` }, 409);

  // The claim creates the clerk's login account (passwordless: they log in with an emailed link).
  const userId = await ensureUser(app.email).catch((e) => { console.error('[ensureUser]', e); return null; });
  let { data: row, error } = await db.from('applications').insert({ ...app, user_id: userId }).select('id').single();
  // Before the clerk-journey migration the user_id column doesn't exist yet.
  if (error && /user_id/.test(error.message)) ({ data: row, error } = await db.from('applications').insert(app).select('id').single());
  if (error || !row) {
    console.error('[application insert]', error);
    await db.from('territories').update({ status: terr.status, held_until: terr.held_until }).eq('id', territoryId);
    return json({ ok: false, error: 'Something went wrong. Please try again.' }, 500);
  }

  const paths: Record<string, string> = {};
  for (const [k, v] of Object.entries(files)) {
    if (!(v instanceof File) || v.size === 0) continue;
    const ext = v.name.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || 'pdf';
    const path = `${row.id}/${k.replace('doc_', '')}.${ext}`;
    const up = await db.storage.from('documents').upload(path, v, { contentType: v.type, upsert: true });
    if (up.error) console.error('[upload]', up.error);
    else paths[k] = path;
  }
  await db.from('applications').update(paths).eq('id', row.id);

  const site = siteFrom(request);
  const link = await loginLink(app.email, site).catch(() => `${site}/login/`);
  await sendEmail({ to: app.email, ...emails.claimReceived({ site, name: app.contact_name, area: terr.name, email: app.email, link }) });
  const admin = adminEmail();
  if (admin) {
    await sendEmail({
      to: admin, replyTo: app.email,
      subject: `New claim: ${terr.name} (${app.business_name})`,
      html: `<p><b>${esc(app.business_name)}</b> (${esc(app.contact_name)}) has claimed <b>${esc(terr.name)}</b>.</p>
        <p>Prices from: £${esc(app.price_from)} ${app.pricing_url ? `(<a href="${esc(app.pricing_url)}">price list</a>)` : ''}<br>Accreditation: ${esc(app.accreditation_body ?? 'none')} ${esc(app.accreditation_number ?? '')}<br>Insurance expires: ${esc(app.insurance_expiry)}<br>
        Email: ${esc(app.email)}<br>Phone: ${esc(app.phone)}</p><p><a href="${site}/admin/">Review it in the admin screen</a></p>`,
    });
  }
  return json({ ok: true, territory: terr.name });
});
