import type { APIRoute } from 'astro';
import { supabaseAdmin, userFrom, json, safe, sendEmail, isEmail } from '../../lib/server';
import { invoiceHtml, gbp, paymentText, type InvoiceData } from '../../lib/invoice';

export const prerender = false;

// Create an invoice for one or more of the clerk's own confirmed jobs (same client), optionally email it,
// and mark each job invoiced with the invoice number.
export const POST: APIRoute = safe(async ({ request }) => {
  const user = await userFrom(request);
  if (!user) return json({ ok: false, error: 'Please log in.' }, 401);
  const body = await request.json();
  const db = supabaseAdmin();
  const lines = (Array.isArray(body.lines) ? body.lines : []).slice(0, 60);
  if (!lines.length) return json({ ok: false, error: 'Pick at least one job.' }, 400);
  const ids = lines.map((x: any) => String(x.id));
  const { data: bks } = await db.from('bookings').select('id,email,name,company,details,listing_id,listings!inner(id,user_id,business_name,contact_name,email,phone,pricing,logo_url)').in('id', ids).eq('listings.user_id', user.id);
  if (!bks || bks.length !== ids.length) return json({ ok: false, error: 'Some of those jobs couldn\'t be found.' }, 404);
  const emails = new Set(bks.map((b) => b.email.toLowerCase()));
  if (emails.size > 1) return json({ ok: false, error: 'One invoice can only go to one client. Pick jobs for the same client.' }, 400);
  const l: any = bks[0].listings;
  const s = l.pricing?.invoice_settings ?? {};
  const date = /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : new Date().toISOString().slice(0, 10);
  const terms = Math.max(0, Math.min(90, Number(s.terms) || 14));
  const due = new Date(Date.parse(`${date}T12:00:00Z`) + terms * 864e5).toISOString().slice(0, 10);
  const next = Math.max(1, Number(s.next) || 1);
  const prefix = s.prefix || (String(l.business_name).replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'INV');
  const number = String(body.number || `${prefix}${String(next).padStart(5, '0')}`).slice(0, 30);
  const data: InvoiceData = {
    number, date, due,
    from: { business: l.business_name, name: l.contact_name, email: l.email, phone: l.phone, address: s.address ?? '', vat: s.vat || undefined, logo: l.logo_url || undefined },
    to: { name: bks[0].name, company: bks[0].company ?? undefined, email: bks[0].email },
    lines: lines.map((x: any) => ({ description: String(x.description ?? '').slice(0, 300), amount: Math.round(Number(x.amount) * 100) / 100 || 0 })),
    payment: paymentText(s, number), payLink: /^https:\/\//.test(s.pay_link ?? '') ? s.pay_link : undefined, note: String(body.note ?? '').slice(0, 600),
  };
  const total = data.lines.reduce((t, x) => t + x.amount, 0);
  if (body.preview) return json({ ok: true, html: invoiceHtml(data), number });

  if (body.send) {
    if (!isEmail(data.to.email)) return json({ ok: false, error: 'This client has no valid email address.' }, 400);
    await sendEmail({ to: data.to.email, replyTo: l.email, subject: `Invoice ${number} from ${l.business_name}: ${gbp(total)}`, html: invoiceHtml(data, false) });
    await sendEmail({ to: l.email, subject: `Copy: invoice ${number} sent to ${data.to.company || data.to.name}`, html: invoiceHtml(data, false) });
  }
  for (const b of bks) {
    const line = lines.find((x: any) => String(x.id) === b.id);
    const details = { ...((b.details as object) ?? {}), invoice: { amount: Math.round(Number(line.amount) * 100) / 100 || 0, ref: number, date, paid: null, sent: !!body.send } };
    await db.from('bookings').update({ details }).eq('id', b.id);
  }
  // Next number for this clerk (all their areas share one invoice series).
  const pricing = { ...(l.pricing ?? {}), invoice_settings: { ...s, next: next + 1 } };
  await db.from('listings').update({ pricing }).eq('user_id', user.id);
  return json({ ok: true, number, html: invoiceHtml(data), sent: !!body.send });
});
