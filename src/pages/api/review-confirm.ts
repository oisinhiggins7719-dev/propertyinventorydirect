import type { APIRoute } from 'astro';
import { supabaseAdmin, sendEmail, adminEmail, esc, rebuildSite, SITE } from '../../lib/server';

export const prerender = false;

// The reviewer clicks the link in their email. The review goes live straight away (no admin approval);
// the clerk is told, and admin gets a copy so anything abusive can be removed.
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
      await db.from('reviews').update({ email_confirmed: true, status: 'approved', decided_at: new Date().toISOString() }).eq('id', r.id);
      const { data: l } = await db.from('listings').select('business_name, contact_name, email').eq('id', r.listing_id).maybeSingle();
      const stars = `${r.rating}★`;
      if (l?.email) await sendEmail({
        to: l.email,
        subject: `New ${stars} review on Property Inventory Direct`,
        html: `<p>Hi ${esc(l.contact_name ?? '')},</p><p>${esc(r.reviewer_name)} left you a ${r.rating}-star review:</p><blockquote>${esc(r.body)}</blockquote>
          <p>It's now on your profile. You can post a public reply from your <a href="${SITE}/dashboard/">dashboard</a>.</p>`,
      });
      const to = (adminEmail() ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      if (to.length) await sendEmail({
        to,
        subject: `${stars} review published for ${l?.business_name ?? 'a clerk'}`,
        html: `<p><b>${esc(r.reviewer_name)}</b> (${esc(r.reviewer_type)}) gave ${r.rating}/5:</p><blockquote>${esc(r.body)}</blockquote>
          <p>It's live. If it's abusive or fake, <a href="${SITE}/admin/">remove it in admin</a>.</p>`,
      });
      await rebuildSite(`review published for ${l?.business_name}`);
    }
    return back('s=ok');
  } catch (e) {
    console.error('[review-confirm]', e);
    return back('s=error');
  }
};
