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

/** What each service actually is, in plain English, for landlords and agents reading a price list. */
export const SERVICE_INFO: Record<string, string> = {
  'Property inventory report': 'A room-by-room record of the condition, contents and cleanliness of the property, with dated photos, done before a tenancy starts.',
  'Check-in inventory': 'The inventory, plus meeting the tenant on move-in day: going through the report with them, noting meter readings and keys, and getting it signed.',
  'Interim inspection': 'A visit part-way through the tenancy to check the property is being looked after and to flag any maintenance or problems early.',
  'Check-out report': 'At the end of the tenancy, the property is compared with the check-in inventory to record any damage, missing items or cleaning needed. This is the evidence used for deposit deductions.',
  'Schedule of condition': 'A dated, photographic record of the property after renovation or building works, so its condition at that point is on record.',
  'Commercial inventory': 'A condition record for offices, shops and industrial units, at the start of a lease, during it, or at the end for dilapidations.',
};

export const SERVICES: string[] = SERVICE_LIST.map((s) => s.name);
/** Services priced by floor area rather than bedrooms, and left unticked by default on the claim form. */
export const COMMERCIAL = ['Commercial inventory'];
