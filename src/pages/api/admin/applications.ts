import type { APIRoute } from 'astro';
import {
  supabaseAdmin, userFrom, adminUserFrom, isAdmin, json, safe, sendEmail, rebuildSite, slugifyServer, siteFrom,
} from '../../../lib/server';
import { emails, ensureUser, loginLink, dateLong } from '../../../lib/emails';
import { notifyWaitlist } from '../../../lib/waitlist';

export const prerender = false;

async function requireAdmin(request: Request) {
  const user = await adminUserFrom(request);
  return user && (await isAdmin(user.email)) ? user : null;
}

// Pending and recent applications, with short-lived links to their documents.
export const GET: APIRoute = safe(async ({ request }) => {
  if (!(await requireAdmin(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const db = supabaseAdmin();
  const { data: apps, error } = await db.from('applications').select('*').order('created_at', { ascending: false }).limit(100);
  if (error) throw error;
  const out = [];
  for (const a of apps ?? []) {
    const docs: Record<string, string> = {};
    for (const k of ['doc_insurance', 'doc_accreditation', 'doc_sample_report', 'doc_price_list']) {
      if (!a[k]) continue;
      const { data } = await db.storage.from('documents').createSignedUrl(a[k], 3600);
      if (data?.signedUrl) docs[k] = data.signedUrl;
    }
    out.push({ ...a, docs });
  }
  const { data: territories } = await db.from('territories').select('id,name,county,status');
  return json({ ok: true, applications: out, territories });
});

// Approve, ask for fixes, or reject an application.
export const POST: APIRoute = safe(async ({ request }) => {
  if (!(await requireAdmin(request))) return json({ ok: false, error: 'Admins only.' }, 403);
  const { id, action, note } = await request.json();
  const db = supabaseAdmin();
  const { data: a } = await db.from('applications').select('*').eq('id', id).maybeSingle();
  if (!a) return json({ ok: false, error: 'Application not found.' }, 404);
  const { data: terr } = await db.from('territories').select('id,name').eq('id', a.territory_id).single();
  const now = new Date().toISOString();
  const site = siteFrom(request);
  const area = terr?.name ?? a.territory_id;

  if (action === 'approve') {
    const slug = `${slugifyServer(a.business_name)}-${a.territory_id}`;
    const userId = a.user_id ?? (await ensureUser(a.email).catch(() => null));
    const expires = new Date(Date.now() + 365 * 864e5);
    const { error } = await db.from('listings').insert({
      user_id: userId, starts_at: now, expires_at: expires.toISOString(),
      territory_id: a.territory_id, application_id: a.id, slug, status: 'live', package: 'founding',
      business_name: a.business_name, contact_name: a.contact_name, email: a.email, phone: a.phone,
      website: a.website, pricing_url: a.pricing_url, price_from: a.price_from, services: a.services, bio: a.bio,
      accreditation_body: a.accreditation_body, accreditation_number: a.accreditation_number,
      insurance_expiry: a.insurance_expiry,
    });
    if (error) return json({ ok: false, error: `Could not create the listing: ${error.message}` }, 409);
    await db.from('territories').update({ status: 'taken', held_until: null, updated_at: now }).eq('id', a.territory_id);
    await db.from('applications').update({ status: 'approved', decided_at: now, admin_note: note ?? null }).eq('id', a.id);

    const link = await loginLink(a.email, site).catch(() => `${site}/login/`);
    await sendEmail({ to: a.email, ...emails.welcome({
      site, name: a.contact_name, area, email: a.email, link,
      profile: `${site}/clerks/${slugifyServer(a.business_name)}/`, expires: dateLong(expires),
    }) });
    await rebuildSite(`approved ${a.business_name} for ${a.territory_id}`);
    return json({ ok: true });
  }

  if (action === 'needs_fixing') {
    await db.from('applications').update({ status: 'needs_fixing', admin_note: note ?? null }).eq('id', a.id);
    // Keep holding the area for another week while they sort it.
    await db.from('territories').update({ held_until: new Date(Date.now() + 7 * 864e5).toISOString(), updated_at: now }).eq('id', a.territory_id);
    await sendEmail({ to: a.email, ...emails.needsFixing({ site, name: a.contact_name, area, note: note ?? '' }) });
    return json({ ok: true });
  }

  if (action === 'reject') {
    await db.from('applications').update({ status: 'rejected', decided_at: now, admin_note: note ?? null }).eq('id', a.id);
    await db.from('territories').update({ status: 'available', held_until: null, updated_at: now }).eq('id', a.territory_id).eq('status', 'pending');
    await sendEmail({ to: a.email, ...emails.rejected({ site, name: a.contact_name, area, note }) });
    await notifyWaitlist(site, [a.territory_id]);
    return json({ ok: true });
  }
  return json({ ok: false, error: 'Unknown action.' }, 400);
});
