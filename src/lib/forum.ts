// Community forum sections, in the order they're shown.
export const FORUM_SECTIONS = [
  { id: 'announcements', name: 'Announcements', blurb: 'News and updates from Property Inventory Direct.', adminOnly: true },
  { id: 'cover', name: 'Cover and work swaps', blurb: 'Need someone to cover a job, or have work to pass on? Post it here.' },
  { id: 'ask', name: 'Ask the community', blurb: 'Questions about inventories, check-ins, check-outs and day-to-day practice.' },
  { id: 'disputes', name: 'Reports and disputes', blurb: 'Wear and tear, deposit disputes, adjudication and how to word things.' },
  { id: 'rules', name: 'Rules and compliance', blurb: 'Legislation, deposit schemes, safety checks and the Renters\' Rights changes.' },
  { id: 'kit', name: 'Software and kit', blurb: 'Report apps, cameras, measuring tools and templates.' },
  { id: 'business', name: 'Growing your business', blurb: 'Pricing, winning agents, marketing and admin.' },
  { id: 'intros', name: 'Introductions', blurb: 'New here? Say hello and where you work.' },
] as const;
export type SectionId = (typeof FORUM_SECTIONS)[number]['id'];
