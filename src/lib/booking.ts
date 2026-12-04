// The booking form, modelled on Ebor Property Co's "Booking Request v.2": the same questions, help text and
// show/hide rules, narrowed to the inventory services a clerk on this site offers. Shared by the form, the API and emails.

export const CUSTOMER_TYPES = ['Estate agent', 'Private landlord', 'Property manager', 'Tenant', 'Other'] as const;
export const COMPANY_TYPES = ['Estate agent', 'Property manager'];

export const ACCESS = ['Pick up/drop off keys', 'Lockbox at property', 'Meet owner/agent at property'] as const;
export const BEDROOMS = ['Studio', '1', '2', '3', '4', '5', '6+'] as const;
export const FURNISHING = ['Non furnished', 'Part furnished', 'Fully furnished'] as const;
export const FURNISHING_HELP =
  'Non furnished: white goods and fitted furniture. Part furnished: as above plus bed frames, dining table and chairs, sofa and so on. Fully furnished: as above plus mattresses, microwave, kettle, bins and so on.';
export const TENANCY_TYPES = ['Single', 'Joint/dual', 'Multiple/HMO'] as const;
export const SIGNED = ['Tenant signed/agreed (recommended)', 'Open'] as const;
export const SIGNED_HELP =
  'Signed or agreed reports are recommended: tenants get the chance to review the inventory and raise any queries about its contents, and their feedback is collated alongside the clerk’s observations. This is widely regarded as best practice. Open inventories are also fit for purpose and accepted by all deposit protection schemes.';
export const READY_HELP =
  'The date the property is fully cleaned, empty (if applicable) and ready for inspection. Preparing it in advance and allowing 2 to 3 days for the inventory makes it much easier to fit you in. The property should be prepared to the standard you expect it returned at the end of the tenancy.';
export const CHECKOUT_HELP =
  'Check-outs are best done as close to the end of the tenancy as possible. Please allow a window of at least 2 working days after the tenancy end date.';
export const INTERIM_HELP =
  'It helps if the clerk can arrange the date and time directly with the tenant: include their contact details, and the date range the inspection should fall in.';
export const COMPLIANCE_LABEL = 'Compliance checks (recommended)';
export const COMPLIANCE_HELP =
  'The property is clean and prepared for the inventory, so it’s the ideal time to check it’s compliant before the tenancy starts. A Safety and Compliance section is added to the report: smoke, heat and carbon monoxide alarms are tested and their expiry dates recorded, along with the consumer unit’s next inspection date. The clerk also checks for damp, mould and leaks, extractor fans, trickle vents and windows, window restrictors, stairs and handrails, fire doors and visible damage to electrical fittings. Each item is rated red, amber or green, so you know before move-in if anything needs putting right. These are visual checks only and don’t replace gas or electrical safety certificates.';
export const COMPLIANCE_FOR = ['Property inventory report', 'Check-in inventory', 'Interim inspection'];
/** The dates that, if tomorrow or sooner, make it a next-day booking. */
export const URGENT_DATES = ['ready_date', 'start_date', 'checkout_by', 'needed_by'];
export const PREMISES_TYPES = ['Office', 'Retail / shop', 'Industrial / warehouse', 'Hospitality / leisure', 'Mixed use', 'Other'] as const;
export const LEASE_STAGES = ['Start of lease (schedule of condition)', 'During the lease', 'End of lease / dilapidations', 'Other'] as const;
export const FLOOR_AREA_HELP = 'Net internal area if you know it; a rough figure is fine. It helps the clerk price the job.';
export const PRICING = ['Yes – I accept the pricing listed on the clerk’s profile', 'No – I need a bespoke quote before booking'] as const;

/** Which questions each service asks (the v.2 form's rules). */
export const SERVICE_FIELDS: Record<string, string[]> = {
  'Property inventory report': ['ready_date', 'start_date', 'bedrooms', 'furnishing', 'addons'],
  'Check-in inventory': ['ready_date', 'start_date', 'handover_time', 'tenancy_type', 'bedrooms', 'furnishing', 'addons'],
  'Interim inspection': ['interim_details', 'bedrooms', 'furnishing'],
  'Check-out report': ['end_date', 'vacant_time', 'checkout_by', 'bedrooms', 'furnishing', 'addons'],
  'Schedule of condition': ['needed_by', 'bedrooms', 'furnishing', 'works_details'],
  'Commercial inventory': ['lease_stage', 'needed_by', 'premises_type', 'floor_area', 'commercial_details'],
};

/** Labels for every answer, in the order they're shown in emails and the dashboard. */
export const LABELS: Record<string, string> = {
  customer_type: 'Booking as',
  name: 'Name',
  company: 'Company',
  email: 'Email',
  phone: 'Phone',
  address: 'Property address',
  access: 'Property access',
  access_notes: 'Access notes',
  service: 'Service',
  ready_date: 'Property ready from',
  start_date: 'Tenancy start date',
  handover_time: 'Handover time',
  tenancy_type: 'Tenancy type',
  signed: 'Signed/agreed or open',
  tenant1_name: 'Tenant 1 name',
  tenant1_email: 'Tenant 1 email',
  tenant1_phone: 'Tenant 1 phone',
  tenant2_name: 'Tenant 2 name',
  tenant2_email: 'Tenant 2 email',
  tenant2_phone: 'Tenant 2 phone',
  other_tenants: 'Tenant details',
  interim_details: 'Interim inspection details',
  end_date: 'Tenancy end date',
  vacant_time: 'Vacant / keys returned by',
  checkout_by: 'Check-out report needed by',
  needed_by: 'Needed by',
  works_details: 'Works completed',
  lease_stage: 'Lease stage',
  premises_type: 'Premises type',
  floor_area: 'Floor area (sq ft)',
  commercial_details: 'About the premises',
  bedrooms: 'Bedrooms',
  furnishing: 'Furnishing',
  compliance: 'Compliance checks',
  addons: 'Add-ons',
  next_day: 'Next-day booking',
  notes: 'Additional details',
  travel_zone: 'Travel',
  estimate: 'Quote',
  visit_date: 'Visit date',
  visit_time: 'Visit time',
  pricing: 'Pricing',
};

/** The date that matters most for each service, used to sort and headline the booking. */
export const KEY_DATE: Record<string, string> = {
  'Property inventory report': 'start_date',
  'Check-in inventory': 'start_date',
  'Check-out report': 'checkout_by',
  'Schedule of condition': 'needed_by',
  'Commercial inventory': 'needed_by',
};
