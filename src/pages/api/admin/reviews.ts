import type { APIRoute } from 'astro';
import { supabaseAdmin, userFrom, adminUserFrom, isAdmin, json, safe, sendEmail, esc, rebuildSite, SITE } from '../../../lib/server';

export const prerender = false;

async function requireAdmin(request: Request) {
  const user = await adminUserFrom(request);
  return user && (await isAdmin(user.email)) ? user : null;
}

export const GET: APIRoute = safe(async ({ request }) => {
  if (!(await requireAdmin(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const { data, error } = await supabaseAdmin().from('reviews')
    .select('id, rating, body, reviewer_name, reviewer_type, reviewer_email, town, status, email_confirmed, created_at, listings(business_name)')
    .order('created_at', { ascending: false }).limit(200);
  if (error) return json({ ok: true, reviews: [], note: 'Run the reviews migration (0004_reviews.sql) to turn reviews on.' });
  return json({ ok: true, reviews: data });
});

// Reviews publish themselves once the reviewer confirms their email. Admin can remove one
// (abuse, fake) or restore it; either way the site rebuilds so the stars update.
export const POST: APIRoute = safe(async ({ request }) => {
  if (!(await requireAdmin(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const { id, action } = await request.json();
  if (!['approve', 'reject', 'remove', 'restore'].includes(action)) return json({ ok: false, error: 'Unknown action.' }, 400);
  const db = supabaseAdmin();
  const { data: r } = await db.from('reviews').select('id, rating, body, reviewer_name, listing_id, listings(business_name, contact_name, email)').eq('id', id).maybeSingle();
  if (!r) return json({ ok: false, error: 'Review not found.' }, 404);
  await db.from('reviews').update({ status: ['approve', 'restore'].includes(action) ? 'approved' : 'rejected', decided_at: new Date().toISOString() }).eq('id', id);
  if (action === 'approve') {
    const l = r.listings as unknown as { business_name: string; contact_name: string; email: string } | null;
    if (l) await sendEmail({
      to: l.email,
      subject: `New ${r.rating}★ review on Property Inventory Direct`,
      html: `<p>Hi ${esc(l.contact_name)},</p><p>${esc(r.reviewer_name)} left you a ${r.rating}-star review:</p><blockquote>${esc(r.body)}</blockquote>
        <p>It's now on your profile. You can post a public reply from your <a href="${SITE}/dashboard/">dashboard</a>.</p>`,
    });
    await rebuildSite(`review approved for ${l?.business_name}`);
  }
  if (action === 'remove' || action === 'restore') await rebuildSite(`review ${action}d`);
  return json({ ok: true });
});
