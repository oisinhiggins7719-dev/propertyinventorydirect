// Open booking requests: a customer asks for a clerk where nobody covers the area yet.
// The admin invites local clerks (job summary only, no customer details) to claim the area.
// The first clerk to claim gets the request automatically, or the admin assigns it by hand.
import { supabaseAdmin, sendEmail, esc } from './server';
import { layout } from './emails';
import { LABELS } from './booking';
import { clerkButtons, respondUrl, subjClerk, subjClient, threadId, dateUk } from './bookingFlow';

/** Google Maps search for inventory clerks near the property, to find people to ring. */
export const mapsSearch = (postcode: string, area = '') =>
  `https://www.google.com/maps/search/${encodeURIComponent(`property inventory clerk ${area || postcode.replace(/\s*\w{3}$/, '')}`)}`;
export const mapsButton = (postcode: string, area = '') =>
  `<p style="margin:0 0 16px"><a href="${mapsSearch(postcode, area)}" style="display:inline-block;background:#fff;color:#13294b;border:2px solid #13294b;border-radius:999px;padding:10px 20px;font-weight:700;text-decoration:none">Find clerks near ${esc(area || postcode)} on Google Maps</a></p>`;

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const row = (k: string, v: string) => `<tr><td style="padding:4px 12px 4px 0;color:#5b6b7f;font-size:14px;white-space:nowrap;vertical-align:top">${k}</td><td style="padding:4px 0;font-weight:700;font-size:15px;color:#13294b">${esc(v)}</td></tr>`;
const box = (rows: string) => `<table role="presentation" style="width:100%;margin:0 0 16px;padding:12px 14px;background:#eef5fc;border-radius:12px;border-collapse:separate">${rows}</table>`;
const p = (s: string) => `<p style="margin:0 0 12px">${s}</p>`;

export function datesOf(d: Record<string, string>) {
  const ks = ['ready_date', 'start_date', 'end_date', 'checkout_by', 'needed_by'].filter((k) => d[k] && isDate(d[k]));
  return ks.length ? ks.map((k) => `${LABELS[k]}: ${dateUk(d[k])}`).join(' · ') : 'Not given';
}

/** The job without anything that identifies the customer: safe to send to a clerk who isn't on the platform yet. */
export function jobSummary(b: any, areaName: string) {
  const d = b.details ?? {};
  return box([
    row('Area', `${areaName}${b.postcode ? ` (${String(b.postcode).replace(/\s*\w{3}$/, '')})` : ''}`),
    row('Job', `${b.service}${d.bedrooms ? `, ${d.bedrooms === 'Studio' ? 'studio' : d.bedrooms + ' bed'}` : ''}${d.furnishing ? `, ${String(d.furnishing).toLowerCase()}` : ''}`),
    row('Dates', datesOf(d)),
    row('Booking as', d.customer_type ?? 'Not given'),
  ].join(''));
}

/** Full answers, for the clerk once the request is theirs. */
export function fullTable(d: Record<string, string>) {
  return `<table cellpadding="6" style="border-collapse:collapse;margin:0 0 12px;font-size:15px;width:100%">${Object.keys(LABELS).filter((k) => d[k])
    .map((k) => `<tr><td style="color:#6b7785;vertical-align:top;white-space:nowrap;border-top:1px solid #eef2f6">${LABELS[k]}</td><td style="border-top:1px solid #eef2f6"><b>${esc(isDate(d[k]) ? dateUk(d[k]) : d[k])}</b></td></tr>`).join('')}</table>`;
}

/** Hand an open request to a clerk: it becomes a normal booking request in their dashboard, and both sides are emailed. */
export async function assignOpen(site: string, bookingId: string, listingId: string, how: 'admin' | 'claim' = 'admin') {
  const db = supabaseAdmin();
  const { data: l } = await db.from('listings').select('id,business_name,contact_name,email,phone,status').eq('id', listingId).maybeSingle();
  if (!l || l.status !== 'live') return { ok: false, error: 'That clerk isn\'t live.' };
  const { data: b } = await db.from('bookings').update({ listing_id: l.id, status: 'requested' })
    .eq('id', bookingId).is('listing_id', null).eq('status', 'open').select('*').maybeSingle();
  if (!b) return { ok: false, error: 'That request has already been matched or closed.' };
  const details = { ...(b.details ?? {}), matched_at: new Date().toISOString(), matched_by: how };
  await db.from('bookings').update({ details }).eq('id', b.id);
  const d = b.details ?? {};
  await sendEmail({
    to: l.email, replyTo: b.email, subject: subjClerk(b), thread: threadId(b),
    html: layout({ site, heading: 'You have a new booking request',
      body: p(`Hi ${esc(l.contact_name || l.business_name)},`) +
        p(`${how === 'claim' ? 'Thanks for claiming the area. ' : ''}${esc(b.name)}${b.company && b.company !== b.name ? ` (${esc(b.company)})` : ''} asked Property Inventory Direct for a clerk${b.postcode ? ` in ${esc(b.postcode)}` : ''}, and the request is now yours. They haven't seen your prices yet, so confirm your price when you accept, or propose one.`) +
        fullTable(d) + clerkButtons(site, b.clerk_token) }),
  });
  await sendEmail({
    to: b.email, replyTo: l.email, subject: subjClient(b, l), thread: threadId(b),
    html: layout({ site, heading: `We've matched you with ${esc(l.business_name)}`,
      body: p(`Hi ${esc(d.name || b.name)},`) +
        p(`Good news: <b>${esc(l.business_name)}</b>, an independent inventory clerk local to you, has your request for a ${esc(b.service.toLowerCase())}${b.postcode ? ` at ${esc(b.postcode)}` : ''}. They'll confirm the date and price with you directly, usually within two working days.`) +
        p(`Reply to this email or call ${esc(l.phone)} to reach them. <a href="${respondUrl(site, b.client_token, 'message')}">Manage your request</a>.`) }),
  });
  return { ok: true, clerk: l.business_name };
}

/** A clerk has just claimed an area: give them any open requests waiting there. */
export async function assignWaiting(site: string, territoryId: string, listingId: string) {
  const db = supabaseAdmin();
  const { data } = await db.from('bookings').select('id').eq('territory_id', territoryId).is('listing_id', null).eq('status', 'open');
  const out: string[] = [];
  for (const r of data ?? []) { const x = await assignOpen(site, r.id, listingId, 'claim'); if (x.ok) out.push(r.id); }
  return out;
}
