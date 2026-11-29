/**
 * Safety-critical dietary needs. A preference ("vegetarian") and an allergy ("nut allergy") are not the same thing to a
 * kitchen: an allergy can put a guest in hospital. This module picks the allergy readings out of a guest's dietary list so
 * the caterer brief and the Stage can single them out. Pure; browser-safe. It never changes a count or a status.
 */
import type { DietaryItem, GuestRow } from "./types";

/** Canonical labels (src/lib/dietary.ts) that are allergies. */
export const ALLERGEN_LABELS = ["nut allergy", "shellfish allergy"] as const;

/** Free-text "other" notes that are really allergies ("allergic to sesame", "egg allergy"). */
const ALLERGY_NOTE = /\ballerg|anaphyla|epipen|\bcoeliac\b|\bceliac\b/i;

export function isAllergyItem(d: DietaryItem): boolean {
  if ((ALLERGEN_LABELS as readonly string[]).includes(d.label)) return true;
  return d.label === "other" && !!d.note && ALLERGY_NOTE.test(d.note);
}

export interface AllergyParty {
  guestId: string;
  name: string;
  vip: boolean;
  seats: number;
  /** "nut allergy x2", "allergic to sesame": words to print. */
  needs: string[];
}

/** Seated parties with at least one allergy, in roster order. Only people who will be fed (ATTENDING). */
export function allergyParties(rows: GuestRow[]): AllergyParty[] {
  const out: AllergyParty[] = [];
  for (const r of rows) {
    if (r.status !== "ATTENDING" || r.seats <= 0) continue;
    const items = r.dietary.filter(isAllergyItem);
    if (items.length === 0) continue;
    out.push({
      guestId: r.guestId,
      name: r.name,
      vip: r.vip,
      seats: r.seats,
      needs: items.map((d) => (d.label === "other" ? d.note ?? "allergy" : d.label) + (d.count > 1 ? ` x${d.count}` : "")),
    });
  }
  return out;
}

/** People with each allergy across the room. */
export function allergyTotals(rows: GuestRow[]): { label: string; count: number }[] {
  const t = new Map<string, number>();
  for (const r of rows) {
    if (r.status !== "ATTENDING" || r.seats <= 0) continue;
    for (const d of r.dietary.filter(isAllergyItem)) {
      const key = d.label === "other" ? (d.note ?? "allergy").toLowerCase() : d.label;
      t.set(key, (t.get(key) ?? 0) + Math.max(1, d.count));
    }
  }
  return [...t.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => a.label.localeCompare(b.label));
}
