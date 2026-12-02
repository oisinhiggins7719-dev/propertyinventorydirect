import type { APIRoute } from 'astro';
import {
  supabaseAdmin, userFrom, isAdmin, json, safe, sendEmail, esc, rebuildSite, slugifyServer, SITE,
} from '../../../lib/server';

export const prerender = false;

async function requireAdmin(request: Request) {
  const user = await userFrom(request);
  return user && isAdmin(user.email) ? user : null;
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

  if (action === 'approve') {
    const slug = `${slugifyServer(a.business_name)}-${a.territory_id}`;
    const { error } = await db.from('listings').insert({
      territory_id: a.territory_id, application_id: a.id, slug, status: 'live', package: 'founding',
      business_name: a.business_name, contact_name: a.contact_name, email: a.email, phone: a.phone,
      website: a.website, pricing_url: a.pricing_url, price_from: a.price_from, services: a.services, bio: a.bio,
      accreditation_body: a.accreditation_body, accreditation_number: a.accreditation_number,
      insurance_expiry: a.insurance_expiry,
    });
    if (error) return json({ ok: false, error: `Could not create the listing: ${error.message}` }, 409);
    await db.from('territories').update({ status: 'taken', held_until: null, updated_at: now }).eq('id', a.territory_id);
    await db.from('applications').update({ status: 'approved', decided_at: now, admin_note: note ?? null }).eq('id', a.id);

    // Login invite: a one-click magic link straight into their dashboard.
    const invite = await db.auth.admin.inviteUserByEmail(a.email, { redirectTo: `${SITE}/dashboard/` });
    if (invite.error && !/already/i.test(invite.error.message)) console.error('[invite]', invite.error);
    await sendEmail({
      to: a.email,
      subject: `You're live: ${terr?.name} on Property Inventory Direct`,
      html: `<p>Hi ${esc(a.contact_name)},</p><p>Your listing for <b>${esc(terr?.name)}</b> is approved and live. Your free year starts today.</p>
        <p>Log in at <a href="${SITE}/login/">${SITE}/login/</a> with this email address to add your logo, edit your details and see your enquiries.</p>
        <p>Property Inventory Direct</p>`,
    });
    await rebuildSite(`approved ${a.business_name} for ${a.territory_id}`);
    return json({ ok: true });
  }

  if (action === 'needs_fixing') {
    await db.from('applications').update({ status: 'needs_fixing', admin_note: note ?? null }).eq('id', a.id);
    // Keep holding the area for another week while they sort it.
    await db.from('territories').update({ held_until: new Date(Date.now() + 7 * 864e5).toISOString(), updated_at: now }).eq('id', a.territory_id);
    await sendEmail({
      to: a.email,
      subject: `Your claim for ${terr?.name}: one thing to sort`,
      html: `<p>Hi ${esc(a.contact_name)},</p><p>Thanks for claiming <b>${esc(terr?.name)}</b>. Before we can put your listing live:</p>
        <blockquote>${esc(note ?? '')}</blockquote><p>Just reply to this email with what's needed. We're holding the area for you for another 7 days.</p>`,
    });
    return json({ ok: true });
  }

  if (action === 'reject') {
    await db.from('applications').update({ status: 'rejected', decided_at: now, admin_note: note ?? null }).eq('id', a.id);
    await db.from('territories').update({ status: 'available', held_until: null, updated_at: now }).eq('id', a.territory_id).eq('status', 'pending');
    await sendEmail({
      to: a.email,
      subject: `Your claim for ${terr?.name}`,
      html: `<p>Hi ${esc(a.contact_name)},</p><p>Thanks for applying for <b>${esc(terr?.name)}</b>. We're not able to list you at the moment.</p>
        ${note ? `<p>${esc(note)}</p>` : ''}<p>Property Inventory Direct</p>`,
    });
    return json({ ok: true });
  }
  return json({ ok: false, error: 'Unknown action.' }, 400);
});
