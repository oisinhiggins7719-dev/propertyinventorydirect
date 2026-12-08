import type { APIRoute } from 'astro';
import { supabaseAdmin, adminUserFrom, json, safe, sendEmail, siteFrom, esc, clean } from '../../../lib/server';
import { layout } from '../../../lib/emails';
import { subjClerk, threadId, clerkButtons } from '../../../lib/bookingFlow';

export const prerender = false;

// Every booking request: who asked, which clerk it went to, and how long it has waited for an answer.
export const GET: APIRoute = safe(async ({ request }) => {
  if (!(await adminUserFrom(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const db = supabaseAdmin();
  const { data, error } = await db.from('bookings')
    .select('id,created_at,decided_at,status,service,key_date,proposed_date,customer_type,name,company,email,phone,address,postcode,bedrooms,thread,listings(business_name,contact_name,email,phone,territory_id,territories(name))')
    .order('created_at', { ascending: false }).limit(500);
  if (error) throw error;
  const bookings = (data ?? []).map((b: any) => {
    const t = (b.thread ?? []) as any[];
    const last = t[t.length - 1] ?? null;
    return {
      id: b.id, at: b.created_at, decidedAt: b.decided_at, status: b.status, service: b.service,
      keyDate: b.key_date, proposedDate: b.proposed_date, bedrooms: b.bedrooms,
      customer: { name: b.name, company: b.company, type: b.customer_type, email: b.email, phone: b.phone },
      property: [b.address, b.postcode].filter(Boolean).join(', '),
      clerk: { business: b.listings?.business_name, contact: b.listings?.contact_name, email: b.listings?.email, phone: b.listings?.phone,
        area: b.listings?.territories?.name ?? b.listings?.territory_id },
      last: last ? { from: last.from, action: last.action, at: last.at } : null,
      messages: t.length,
    };
  });
  return json({ ok: true, bookings });
});

// Nudge the clerk about a request they haven't answered: the same buttons as the original email, in the same thread.
export const POST: APIRoute = safe(async ({ request }) => {
  if (!(await adminUserFrom(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const { action, id } = await request.json();
  if (action !== 'nudge') return json({ ok: false, error: 'Unknown action.' }, 400);
  const db = supabaseAdmin();
  const { data: b } = await db.from('bookings').select('*, listings(contact_name,email)').eq('id', clean(id, 60)).maybeSingle();
  if (!b) return json({ ok: false, error: 'Booking not found.' }, 404);
  if (!['requested', 'proposed'].includes(b.status)) return json({ ok: false, error: 'That request has already been answered.' }, 400);
  const l = b.listings as any;
  const site = siteFrom(request);
  const hrs = Math.round((Date.now() - Date.parse(b.created_at)) / 36e5);
  await sendEmail({ to: l.email, replyTo: b.email, subject: subjClerk(b), thread: threadId(b),
    html: layout({ site, heading: 'Still waiting for your answer',
      body: `<p style="margin:0 0 12px">Hi ${esc(l.contact_name ?? '')},</p><p style="margin:0 0 12px">${esc(b.company || b.name)} asked to book your ${esc(b.service)} at ${esc([b.address, b.postcode].filter(Boolean).join(', '))} ${hrs < 48 ? `${hrs} hours` : `${Math.round(hrs / 24)} days`} ago and hasn't heard back yet. A quick answer, even a no, keeps them coming back to you.</p>${clerkButtons(site, b.clerk_token)}` }) });
  return json({ ok: true, message: `Reminder sent to ${l.email}.` });
});
