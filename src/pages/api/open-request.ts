import type { APIRoute } from 'astro';
import { supabaseAdmin, sendEmail, adminNotify, esc, json, clean, isEmail, safe, siteFrom, looksLikeBot, BOT_ERROR } from '../../lib/server';
import { layout } from '../../lib/emails';
import { LABELS, SERVICE_FIELDS, KEY_DATE, COMPANY_TYPES } from '../../lib/booking';
import { jobSummary, fullTable, mapsButton } from '../../lib/openRequests';

export const prerender = false;
const PC = /[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}/i;
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);

// "Book an inventory clerk" where no clerk covers the area: saved as an open request for an admin to match.
export const POST: APIRoute = safe(async ({ request }) => {
  const f = await request.formData();
  if (looksLikeBot(f)) return json({ ok: false, error: BOT_ERROR }, 400);
  const d: Record<string, string> = {};
  for (const k of Object.keys(LABELS)) { const v = clean(f.get(k), ['notes', 'interim_details'].includes(k) ? 1500 : 200); if (v) d[k] = v; }
  const bad = (error: string) => json({ ok: false, error }, 400);
  if (!d.service || !SERVICE_FIELDS[d.service]) return bad('Please choose a service.');
  if (!d.address || !PC.test(d.address)) return bad('Please add the property address, including the postcode.');
  if (!d.name) return bad('Please add your name.');
  if (!isEmail(d.email ?? '')) return bad('Please enter a valid email address.');
  if (!d.phone) return bad('Please add a phone number.');
  if (COMPANY_TYPES.includes(d.customer_type) && !d.company) return bad('Please add your company name.');
  if (d.service === 'Interim inspection') {
    if (!d.tenant1_name || !d.tenant1_phone) return bad("Interim inspections are arranged with the tenant: please add the tenant's name and phone number.");
    if (!d.interim_details) return bad('Please say when the inspection should happen.');
  }
  if (f.get('terms') !== 'on') return bad('Please tick to agree to the terms.');
  // Only keep the answers that belong to the chosen service.
  const allowed = new Set([...SERVICE_FIELDS[d.service], ...(d.service === 'Interim inspection' ? ['tenant1_name', 'tenant1_phone', 'tenant1_email'] : []), 'customer_type', 'name', 'company', 'email', 'phone', 'address', 'access', 'service', 'notes']);
  for (const k of Object.keys(d)) if (!allowed.has(k)) delete d[k];
  d.pricing = 'Quote needed: matched through Property Inventory Direct';

  const db = supabaseAdmin();
  const postcode = (d.address.match(PC)?.[0] ?? '').toUpperCase().replace(/\s*(\w{3})$/, ' $1');
  const territoryId = clean(f.get('territory'), 120) || null; // set by the page (town page, or the postcode lookup)
  const { data: terr } = territoryId ? await db.from('territories').select('id,name').eq('id', territoryId).maybeSingle() : { data: null };
  const keyField = KEY_DATE[d.service];
  const { data: b, error } = await db.from('bookings').insert({
    listing_id: null, territory_id: terr?.id ?? territoryId, status: 'open', service: d.service,
    key_date: keyField && isDate(d[keyField] ?? '') ? d[keyField] : null,
    customer_type: d.customer_type ?? null, name: d.name, company: d.company ?? null, email: d.email.toLowerCase(), phone: d.phone,
    address: d.address, postcode, bedrooms: d.bedrooms ?? null, pricing_choice: d.pricing,
    details: { ...d, area_name: terr?.name ?? '' }, page_url: clean(f.get('page'), 300) || null,
  }).select('*').single();
  if (error) { console.error('[open request]', error); return json({ ok: false, error: 'Something went wrong. Please try again.' }, 500); }

  const site = siteFrom(request);
  const area = terr?.name ?? postcode;
  await sendEmail({
    to: d.email, subject: `Your inventory request: ${d.service}, ${postcode}`,
    html: layout({ site, heading: 'We have your request',
      body: `<p style="margin:0 0 12px">Hi ${esc(d.name)},</p><p style="margin:0 0 12px">Thanks. We're matching you with an independent inventory clerk local to ${esc(area)}, usually within one working day. They'll then contact you to confirm the date and price. Here's what you asked for:</p>${jobSummary(b, area)}<p style="margin:0 0 12px">This is a request, not a confirmed booking. Property Inventory Direct charges nobody: the clerk quotes and invoices you directly. Questions? Just reply to this email.</p>` }),
  });
  const admins = await adminNotify('open_request');
  if (admins.length) await sendEmail({
    to: admins, replyTo: d.email, subject: `Open request: ${d.service} in ${area} (${postcode})`,
    html: layout({ site, heading: `Open request: ${esc(area)}`, body: `<p style="margin:0 0 12px">No clerk covers this area yet. Find local clerks to ring, then invite them to claim it (or assign it to one) from the admin panel.</p>${mapsButton(postcode, terr?.name ?? '')}${fullTable(d)}`, cta: { label: 'Open requests in admin', url: `${site}/admin/#open` } }),
  });
  return json({ ok: true });
});
