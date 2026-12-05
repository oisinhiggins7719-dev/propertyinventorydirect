import type { APIRoute } from 'astro';
// Blocks everything until launch (PUBLIC_LAUNCHED=true in Vercel), then allows crawling and points at the sitemap.
export const prerender = true;
export const GET: APIRoute = () => {
  const live = import.meta.env.PUBLIC_LAUNCHED === 'true';
  const body = live
    ? 'User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /dashboard/\nDisallow: /admin/\nDisallow: /login/\nDisallow: /booking/\n\nSitemap: https://propertyinventorydirect.co.uk/sitemap-index.xml\n'
    : 'User-agent: *\nDisallow: /\n';
  return new Response(body, { headers: { 'Content-Type': 'text/plain' } });
};
