// @ts-check
import { defineConfig } from 'astro/config';
import vercel from '@astrojs/vercel';
import sitemap from '@astrojs/sitemap';

// Town, county and clerk pages are pre-built at build time (static).
// Forms, clerk accounts and payments run as server routes on Vercel.
export default defineConfig({
  site: 'https://propertyinventorydirect.co.uk',
  output: 'static',
  adapter: vercel(),
  trailingSlash: 'always',
  integrations: [sitemap({ filter: (p) => !/\/(dashboard|admin|login|review-thanks)\//.test(p) })],
});
