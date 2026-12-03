// What an area costs per year after the free 12 months, set by how many privately rented homes it has.
// Kept in step with scripts/04_seed_territories_sql.py, which writes the same price into Supabase.
export const PRICE_TIERS = [
  { min: 15000, price: 149, label: 'Large area', range: '15,000 or more privately rented homes' },
  { min: 6000, price: 89, label: 'Medium area', range: '6,000 to 14,999 privately rented homes' },
  { min: 0, price: 49, label: 'Smaller area', range: 'Under 6,000 privately rented homes' },
] as const;

export const renewalPrice = (privateRented: number) => PRICE_TIERS.find((t) => privateRented >= t.min)!.price;
