// @ts-check
import { defineConfig } from 'astro/config';
import vercel from '@astrojs/vercel';
import sitemap from '@astrojs/sitemap';
import fs from 'node:fs';

// Small neighbourhood pages that stay on the site but out of Google (written by scripts/js/dump_places.ts).
const NOINDEX = new Set(JSON.parse(fs.readFileSync('./data/build/noindex.json', 'utf8')).map((u) => 'https://propertyinventorydirect.co.uk' + u));

// Town, county and clerk pages are pre-built at build time (static).
// Forms, clerk accounts and payments run as server routes on Vercel.
export default defineConfig({
  site: 'https://propertyinventorydirect.co.uk',
  output: 'static',
  adapter: vercel(),
  trailingSlash: 'always',
  integrations: [sitemap({ filter: (p) => !/\/(dashboard|admin|login|review-thanks|booking)\//.test(p) && !NOINDEX.has(p) })],
});
