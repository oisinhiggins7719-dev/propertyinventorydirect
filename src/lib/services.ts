// Services a clerk can tick on the claim form and dashboard. The name is what's stored and shown on listings;
// the note explains it on the forms.
export const SERVICE_LIST = [
  { name: 'Property inventory report', note: 'pre-tenancy report' },
  { name: 'Check-in inventory', note: 'pre-tenancy report with tenant handover' },
  { name: 'Interim inspection', note: 'mid-term inspection' },
  { name: 'Check-out report', note: 'end of tenancy' },
  { name: 'Schedule of condition', note: 'after renovations or works' },
  { name: 'Commercial inventory', note: 'offices, shops and industrial units: lease start, end or dilapidations' },
] as const;

export const SERVICES: string[] = SERVICE_LIST.map((s) => s.name);
/** Services priced by floor area rather than bedrooms, and left unticked by default on the claim form. */
export const COMMERCIAL = ['Commercial inventory'];
