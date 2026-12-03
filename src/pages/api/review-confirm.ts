import type { APIRoute } from 'astro';
import { supabaseAdmin, sendEmail, adminEmail, esc, SITE } from '../../lib/server';

export const prerender = false;

// The reviewer clicks the link in their email. The review then joins the admin queue.
export const GET: APIRoute = async ({ url }) => {
  const token = url.searchParams.get('t') ?? '';
  const back = (q: string) => new Response(null, { status: 303, headers: { Location: `${SITE}/review-thanks/?${q}` } });
  if (!/^[0-9a-f-]{36}$/i.test(token)) return back('s=invalid');
  try {
    const db = supabaseAdmin();
    const { data: r } = await db.from('reviews').select('id, listing_id, rating, body, reviewer_name, reviewer_type, email_confirmed')
      .eq('confirm_token', token).maybeSingle();
    if (!r) return back('s=invalid');
    if (!r.email_confirmed) {
      await db.from('reviews').update({ email_confirmed: true }).eq('id', r.id);
      const { data: l } = await db.from('listings').select('business_name').eq('id', r.listing_id).maybeSingle();
      const to = (adminEmail() ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      if (to.length) await sendEmail({
        to,
        subject: `New ${r.rating}★ review for ${l?.business_name ?? 'a clerk'}`,
        html: `<p><b>${esc(r.reviewer_name)}</b> (${esc(r.reviewer_type)}) gave ${r.rating}/5:</p><blockquote>${esc(r.body)}</blockquote>
          <p><a href="${SITE}/admin/">Approve or reject it in admin</a></p>`,
      });
    }
    return back('s=ok');
  } catch (e) {
    console.error('[review-confirm]', e);
    return back('s=error');
  }
};
