import type { APIRoute } from 'astro';
import { json, safe, siteFrom } from '../../lib/server';
import { getByToken, respond, type Action } from '../../lib/bookingFlow';

export const prerender = false;

// Clerk or customer acting from the private link in their email. The link is the key; no login.
export const POST: APIRoute = safe(async ({ request }) => {
  const f = await request.formData();
  const found = await getByToken(String(f.get('t') ?? ''));
  if (!found) return json({ ok: false, error: 'This link is not valid.' }, 404);
  const action = String(f.get('action') ?? '') as Action;
  if (!['accept', 'decline', 'propose', 'message', 'report', 'price', 'price_accept', 'price_reject'].includes(action)) return json({ ok: false, error: 'Unknown action.' }, 400);
  const { booking, role } = found;
  if (['confirmed', 'declined', 'cancelled'].includes(booking.status) && action !== 'message' && !(action === 'report' && booking.status === 'confirmed')) {
    return json({ ok: false, error: `This booking is already ${booking.status}. You can still send a message.` }, 409);
  }
  try {
    const reportUrl = String(f.get('report_url') ?? '').trim();
    const reportPath = String(f.get('report_path') ?? '');
    const status = await respond(booking, role, action, {
      date: String(f.get('date') ?? ''), time: String(f.get('time') ?? ''), price: String(f.get('price') ?? ''), message: String(f.get('message') ?? ''), site: siteFrom(request),
      reportUrl: /^https:\/\//.test(reportUrl) ? reportUrl : undefined,
      reportPath: reportPath.startsWith(`${booking.id}/`) ? reportPath : undefined,
    });
    return json({ ok: true, status });
  } catch (e) {
    return json({ ok: false, error: (e as Error).message }, 400);
  }
});
