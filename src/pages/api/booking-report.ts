import type { APIRoute } from 'astro';
import { supabaseAdmin, userFrom, json, safe } from '../../lib/server';
import { getByToken } from '../../lib/bookingFlow';

export const prerender = false;

// A signed upload link for the finished report PDF, for the clerk who owns the booking
// (from the private link in their email, or logged in to the dashboard).
export const POST: APIRoute = safe(async ({ request }) => {
  const body = await request.json();
  let bookingId: string | null = null;
  if (body.t) {
    const found = await getByToken(String(body.t));
    if (found?.role === 'clerk') bookingId = found.booking.id;
  } else if (body.id) {
    const user = await userFrom(request);
    if (user) {
      const { data } = await supabaseAdmin().from('bookings').select('id, listings(user_id)').eq('id', body.id).maybeSingle();
      if ((data?.listings as any)?.user_id === user.id) bookingId = data!.id;
    }
  }
  if (!bookingId) return json({ ok: false, error: 'Not allowed.' }, 403);
  if (Number(body.size) > 50 * 1024 * 1024) return json({ ok: false, error: 'Reports must be under 50 MB. Send a link instead.' }, 400);
  const path = `${bookingId}/report-${Date.now()}.pdf`;
  const { data, error } = await supabaseAdmin().storage.from('reports').createSignedUploadUrl(path);
  if (error) throw error;
  return json({ ok: true, path, token: data.token });
});
