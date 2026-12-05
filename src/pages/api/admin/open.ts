import type { APIRoute } from 'astro';
import { supabaseAdmin, adminUserFrom, json, safe, isEmail, sendEmail, siteFrom, esc } from '../../../lib/server';
import { layout } from '../../../lib/emails';
import { jobSummary, assignOpen } from '../../../lib/openRequests';

export const prerender = false;

// Open booking requests (no clerk in the area yet): list, invite clerks to claim, assign, or close.
export const GET: APIRoute = safe(async ({ request }) => {
  if (!(await adminUserFrom(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const db = supabaseAdmin();
  const [{ data: open }, { data: done }, { data: ls }] = await Promise.all([
    db.from('bookings').select('*').is('listing_id', null).eq('status', 'open').order('created_at', { ascending: false }).limit(200),
    db.from('bookings').select('id,service,postcode,territory_id,status,details,created_at,listings(business_name)').not('territory_id', 'is', null).not('details->>area_name', 'is', null).neq('status', 'open').order('created_at', { ascending: false }).limit(20),
    db.from('listings').select('id,business_name,territory_id,territories(name)').eq('status', 'live').order('business_name'),
  ]);
  return json({ ok: true, open: open ?? [], done: done ?? [], listings: (ls ?? []).map((l: any) => ({ id: l.id, business_name: l.business_name, territory_id: l.territory_id, area: l.territories?.name ?? l.territory_id })) });
});

export const POST: APIRoute = safe(async ({ request }) => {
  if (!(await adminUserFrom(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const body = await request.json().catch(() => ({}));
  const db = supabaseAdmin();
  const site = siteFrom(request);
  const { data: b } = await db.from('bookings').select('*').eq('id', String(body.id ?? '')).maybeSingle();
  if (!b) return json({ ok: false, error: 'Request not found.' }, 404);
  const area = b.details?.area_name || b.postcode;

  // The invite a clerk receives: job summary only (no customer details) and a link to claim the area.
  const inviteMail = (note: string) => {
    const claim = b.territory_id ? `${site}/claim/${b.territory_id}/` : `${site}/for-clerks/claim/`;
    return {
      subject: `Inventory job in ${area}: ${b.service}`,
      html: layout({ site, heading: `A job in ${esc(area)}, if you want it`,
        body: `<p style="margin:0 0 12px">Hi,</p><p style="margin:0 0 12px">A ${b.details?.customer_type ? esc(String(b.details.customer_type).toLowerCase()) : 'customer'} has asked Property Inventory Direct for an inventory clerk in ${esc(area)}, and nobody covers that area on the site yet.</p>${jobSummary(b, area)}${note ? `<p style="margin:0 0 12px">${esc(note).replace(/\n/g, '<br>')}</p>` : ''}<p style="margin:0 0 12px">Claim ${esc(area)} on Property Inventory Direct and this request is passed to you straight away, with the customer's details. You quote and invoice them directly: no commission, and the area is free for the first 12 months. After that, every booking request for ${esc(area)} comes to you too.</p><p style="margin:0 0 12px">The first clerk to claim the area gets the job.</p>`,
        cta: { label: `Claim ${area} and take this job`, url: claim } }),
    };
  };

  if (body.action === 'preview') return json({ ok: true, ...inviteMail(String(body.note ?? '').trim().slice(0, 800)) });

  if (body.action === 'invite') {
    if (b.status !== 'open') return json({ ok: false, error: 'This request has already been matched or closed.' }, 400);
    const to = [...new Set(String(body.emails ?? '').split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(isEmail))].slice(0, 30);
    if (!to.length) return json({ ok: false, error: 'Add at least one email address.' }, 400);
    const mail = inviteMail(String(body.note ?? '').trim().slice(0, 800));
    // One email per clerk, job summary only: the customer's details go to whoever claims the area.
    for (const e of to) await sendEmail({ to: e, ...mail });
    const invites = [...(b.details?.invites ?? []), ...to.map((email) => ({ email, at: new Date().toISOString() }))];
    await db.from('bookings').update({ details: { ...(b.details ?? {}), invites } }).eq('id', b.id);
    return json({ ok: true, sent: to.length });
  }

  if (body.action === 'assign') {
    const r = await assignOpen(site, b.id, String(body.listing_id ?? ''), 'admin');
    return json(r, r.ok ? 200 : 400);
  }

  if (body.action === 'close') {
    if (b.status !== 'open') return json({ ok: false, error: 'This request has already been matched or closed.' }, 400);
    await db.from('bookings').update({ status: 'cancelled', decided_at: new Date().toISOString(), details: { ...(b.details ?? {}), closed_at: new Date().toISOString() } }).eq('id', b.id);
    if (body.notify) await sendEmail({
      to: b.email, subject: `Your inventory request: ${b.service}, ${b.postcode}`,
      html: layout({ site, heading: 'We couldn\'t find a clerk this time',
        body: `<p style="margin:0 0 12px">Hi ${esc(b.name)},</p><p style="margin:0 0 12px">Sorry: we weren't able to find an independent clerk available for your ${esc(b.service.toLowerCase())} in ${esc(area)}${b.key_date ? ' on those dates' : ''}.${body.message ? ` ${esc(String(body.message).slice(0, 600))}` : ''}</p><p style="margin:0 0 12px">More clerks join every week, so it's worth <a href="${site}/property-inventory/">searching again</a> for your next one.</p>` }),
    });
    return json({ ok: true });
  }
  return json({ ok: false, error: 'Unknown action.' }, 400);
});
