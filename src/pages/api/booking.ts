import type { APIRoute } from 'astro';
import { supabaseAdmin, sendEmail, adminEmail, adminNotify, esc, json, clean, isEmail, safe, userFrom, siteFrom, looksLikeBot, BOT_ERROR } from '../../lib/server';
import { layout } from '../../lib/emails';
import { LABELS, SERVICE_FIELDS, KEY_DATE, COMPANY_TYPES, PRICING } from '../../lib/booking';
import { clerkButtons, respondUrl, respond, remindUnanswered, subjClerk, subjClient, threadId, type Action } from '../../lib/bookingFlow';

export const prerender = false;

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const quote0 = (d: Record<string, string>) => d.pricing === PRICING[1];
const dateUk = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
const pretty = (k: string, v: string) => (k.endsWith('_date') || k === 'checkout_by' || k === 'needed_by') && isDate(v) ? dateUk(v) : v;

export function answersTable(d: Record<string, string>) {
  return `<table cellpadding="6" style="border-collapse:collapse;margin:0 0 12px;font-size:15px;width:100%">${Object.keys(LABELS)
    .filter((k) => d[k]).map((k) => `<tr><td style="color:#6b7785;vertical-align:top;white-space:nowrap;border-top:1px solid #eef2f6">${LABELS[k]}</td><td style="border-top:1px solid #eef2f6"><b>${esc(pretty(k, d[k]))}</b></td></tr>`).join('')}</table>`;
}

// A landlord, agent or tenant books a clerk on the site. The clerk is emailed straight away and confirms from their dashboard.
export const POST: APIRoute = safe(async ({ request }) => {
  const f = await request.formData();
  if (looksLikeBot(f)) return json({ ok: false, error: BOT_ERROR }, 400);
  const listingId = clean(f.get('listing'), 60);
  const d: Record<string, string> = {};
  for (const k of Object.keys(LABELS)) {
    const v = k === 'addons' ? f.getAll('addons').map((x) => clean(x, 120)).filter(Boolean).join('; ') : clean(f.get(k), k.endsWith('details') || k === 'notes' || k === 'other_tenants' ? 1500 : 200);
    if (v) d[k] = v;
  }
  const need = (k: string, msg: string) => { if (!d[k]) throw new UserError(msg); };
  try {
    need('customer_type', 'Please say what best describes you.');
    need(COMPANY_TYPES.includes(d.customer_type) ? 'company' : 'name', COMPANY_TYPES.includes(d.customer_type) ? 'Please add your company name.' : 'Please add your name.');
    if (!isEmail(d.email ?? '')) throw new UserError('Please enter a valid email address.');
    need('phone', 'Please add a phone number.');
    need('address', 'Please add the full address of the property, including the postcode.');
    need('access', 'Please choose how the clerk will get into the property.');
    need('service', 'Please choose a service.');
    if (!/[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}/i.test(d.address)) throw new UserError('Please include the postcode in the property address.');
    for (const k of SERVICE_FIELDS[d.service] ?? []) {
      if (['handover_time', 'vacant_time', 'addons', 'tenancy_type'].includes(k)) continue;
      need(k, `Please fill in: ${LABELS[k].toLowerCase()}.`);
    }
    if (d.service === 'Check-in inventory') { need('tenancy_type', 'Please choose the tenancy type.'); need('signed', 'Please choose signed/agreed or open.'); }
    const limit = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
    const urgent = ['ready_date', 'start_date', 'checkout_by', 'needed_by'].some((k) => (SERVICE_FIELDS[d.service] ?? []).includes(k) && d[k] && d[k] <= limit);
    if (urgent && !d.next_day) throw new UserError('Please accept the next-day surcharge, or pick a later date.');
    if (!urgent) delete d.next_day;
    need('pricing', 'Please confirm the pricing.');
    if (f.get('terms') !== 'on') throw new UserError('Please accept the terms.');
  } catch (e) {
    if (e instanceof UserError) return json({ ok: false, error: e.message }, 400);
    throw e;
  }

  const db = supabaseAdmin();
  const { data: l } = await db.from('listings').select('id,business_name,contact_name,email,phone,status,booking_mode,services').eq('id', listingId).maybeSingle();
  if (!l || l.status !== 'live' || l.booking_mode === 'own') return json({ ok: false, error: 'This clerk takes bookings through their own website.' }, 400);
  const keyField = KEY_DATE[d.service];
  const row = {
    listing_id: l.id, service: d.service, key_date: keyField && isDate(d[keyField] ?? '') ? d[keyField] : null,
    customer_type: d.customer_type, name: d.name || d.company, company: d.company ?? null, email: d.email.toLowerCase(), phone: d.phone,
    address: d.address, postcode: (d.address.match(/[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}/i)?.[0] ?? '').toUpperCase(),
    bedrooms: d.bedrooms ?? null, pricing_choice: d.pricing, details: d, page_url: clean(f.get('page'), 300) || null,
  };
  const { data: saved, error } = await db.from('bookings').insert(row).select('id,clerk_token,client_token').single();
  if (error) throw error;

  const site = siteFrom(request);
  const table = answersTable(d);
  // The job at a glance, above the full answers: report type, price, address, keys and dates.
  const dates = ['ready_date', 'start_date', 'end_date', 'checkout_by', 'needed_by'].filter((k) => d[k] && isDate(d[k]));
  const range = dates.length > 1 ? `${dateUk(d[dates[0]])} to ${dateUk(d[dates[dates.length - 1]])}` : dates.length ? dateUk(d[dates[0]]) : 'Not given';
  const cost = d.estimate ? String(d.estimate).split(' (')[0] : (quote0(d) ? 'Quote requested' : 'On request');
  const sumRow = (k: string, v: string) => `<tr><td style="padding:4px 12px 4px 0;color:#5b6b7f;font-size:14px;white-space:nowrap;vertical-align:top">${k}</td><td style="padding:4px 0;font-weight:700;font-size:15px;color:#13294b">${esc(v)}</td></tr>`;
  const summary = `<table role="presentation" style="width:100%;margin:0 0 16px;padding:12px 14px;background:#eef5fc;border-radius:12px;border-collapse:separate">
    ${sumRow('Report', d.service + (d.bedrooms ? `, ${d.bedrooms === 'Studio' ? 'studio' : d.bedrooms + ' bed'}` : '') + (d.furnishing ? `, ${d.furnishing.toLowerCase()}` : ''))}
    ${sumRow('Price', cost)}
    ${sumRow('Address', d.address)}
    ${sumRow('Keys', [d.access, d.access_notes].filter(Boolean).join(': ') || 'Not given')}
    ${sumRow(dates.length > 1 ? 'Dates' : 'Date', range)}
  </table>`;
  const quote = quote0(d);
  const headline = `${d.service}${row.key_date ? `, ${dateUk(row.key_date)}` : ''} · ${row.postcode}`;
  const clerkMail = await sendEmail({
    to: l.email, replyTo: d.email,
    subject: subjClerk({ ...row, id: saved.id }), thread: threadId(saved),
    html: layout({ site, heading: quote ? 'New booking request (quote needed)' : 'You have a new booking request',
      body: `<p style="margin:0 0 12px">Hi ${esc(l.contact_name)},</p><p style="margin:0 0 12px">${esc(row.name)}${d.company && d.name ? ` (${esc(d.company)})` : ''} has asked to book you${quote ? ' and would like a quote first' : ''}${d.next_day ? '. <b>It\'s a next-day booking.</b>' : ':'}</p>${summary}${clerkButtons(site, saved.clerk_token)}${table}${clerkButtons(site, saved.clerk_token)}` }),
  });
  await sendEmail({
    to: d.email, replyTo: l.email,
    subject: subjClient(row, l), thread: threadId(saved),
    html: layout({ site, heading: `Request sent to ${esc(l.business_name)}`,
      body: `<p style="margin:0 0 12px">Hi ${esc(d.name || d.company)},</p><p style="margin:0 0 12px">Your request is with <b>${esc(l.business_name)}</b>. They'll confirm with you directly, usually within two working days. Here's what you sent:</p>${summary}${table}
        <p style="margin:0 0 12px">Reply to this email or call ${esc(l.phone)} to reach them. Need to change the date or cancel? <a href="${respondUrl(site, saved.client_token, 'message')}">Manage your request</a>.</p>` }),
  });
  // Admin copy, but not to an address that has just had the clerk's own email (one person, one email).
  const admins = (await adminNotify('booking')).filter((s) => s.toLowerCase() !== String(l.email).toLowerCase());
  if (admins.length) await sendEmail({ to: admins, subject: `Booking request: ${l.business_name} · ${headline}`, html: summary + table });
  // Each new request also sweeps up older ones still unanswered after a day (the daily job catches the rest).
  await remindUnanswered(site, 24).catch((e) => console.error('[remind]', e));
  return json({ ok: true, clerk: l.business_name, mail: (clerkMail as { ok?: boolean }).ok !== false, id: saved.id });
});

class UserError extends Error {}

// The same steps from the clerk's dashboard: accept, decline, suggest another date or message.
export const PATCH: APIRoute = safe(async ({ request }) => {
  const user = await userFrom(request);
  if (!user) return json({ ok: false, error: 'Please log in.' }, 401);
  const { id, action, date, note, reportUrl, reportPath, ids, amount: invAmount, ref: invRef } = await request.json();
  // Invoice tracking (clerk only, no emails): mark invoiced, paid, unpaid or undo.
  if (typeof action === 'string' && action.startsWith('invoice_')) {
    const db1 = supabaseAdmin();
    const { data: bk } = await db1.from('bookings').select('id,details,listings!inner(user_id)').eq('id', id).maybeSingle();
    if (!bk || (bk.listings as any)?.user_id !== user.id) return json({ ok: false, error: 'Booking not found.' }, 404);
    const details: any = { ...((bk.details as object) ?? {}) };
    const act = action.slice(8);
    if (act === 'invoice') {
      const amount = Math.round(Number(invAmount) * 100) / 100;
      if (!(amount >= 0 && amount < 100000)) return json({ ok: false, error: 'Check the amount.' }, 400);
      details.invoice = { amount, ref: String(invRef ?? '').trim().slice(0, 40), date: /^\d{4}-\d{2}-\d{2}$/.test(String(date)) ? date : new Date().toISOString().slice(0, 10), paid: null };
    } else if (act === 'paid' && details.invoice) details.invoice = { ...details.invoice, paid: new Date().toISOString().slice(0, 10) };
    else if (act === 'unpaid' && details.invoice) details.invoice = { ...details.invoice, paid: null };
    else if (act === 'undo') delete details.invoice;
    // Void: an invoice that was raised in error (kept, with its number, but counted as £0), or a finished job with nothing to bill.
    else if (act === 'void') {
      const today = new Date().toISOString().slice(0, 10);
      details.invoice = details.invoice ? { ...details.invoice, void: today, paid: null } : { amount: 0, ref: '', date: today, paid: null, void: today, nocharge: true };
    } else if (act === 'unvoid' && details.invoice) {
      if (details.invoice.nocharge) delete details.invoice; else { const { void: _v, ...rest } = details.invoice; details.invoice = rest; }
    }
    await db1.from('bookings').update({ details }).eq('id', bk.id);
    return json({ ok: true, details });
  }
  // Order of visits on a day (dashboard drag): saved per booking, no emails.
  if (action === 'order' && Array.isArray(ids)) {
    const db0 = supabaseAdmin();
    const { data: own } = await db0.from('bookings').select('id,details,listings!inner(user_id)').in('id', ids.slice(0, 50)).eq('listings.user_id', user.id);
    for (const b of own ?? []) await db0.from('bookings').update({ details: { ...(b.details as object ?? {}), visit_order: ids.indexOf(b.id) } }).eq('id', b.id);
    return json({ ok: true });
  }
  const act = ({ confirmed: 'accept', declined: 'decline' } as Record<string, Action>)[action] ?? (action as Action);
  if (!['accept', 'decline', 'propose', 'message', 'report', 'cancel'].includes(act)) return json({ ok: false, error: 'Unknown action.' }, 400);
  const db = supabaseAdmin();
  const { data: bk } = await db.from('bookings').select('*, listings(id,user_id,business_name,contact_name,email,phone)').eq('id', id).maybeSingle();
  if (!bk || (bk.listings as any)?.user_id !== user.id) return json({ ok: false, error: 'Booking not found.' }, 404);
  try {
    const body2 = { date, message: note, site: siteFrom(request), reportUrl: typeof reportUrl === 'string' && /^https:\/\//.test(reportUrl) ? reportUrl : undefined, reportPath: typeof reportPath === 'string' && reportPath.startsWith(`${bk.id}/`) ? reportPath : undefined };
    const status = await respond(bk, 'clerk', act, body2);
    return json({ ok: true, status });
  } catch (e) {
    return json({ ok: false, error: (e as Error).message }, 400);
  }
});
