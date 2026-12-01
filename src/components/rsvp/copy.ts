/** Plain-English wording for the guest RSVP page. Pure, so it is tested without a browser. */
import type { RsvpAnswer } from "@/lib/rsvp/core";

export const DIET_TEXT: Record<string, { name: string; allergy?: boolean }> = {
  vegetarian: { name: "Vegetarian" },
  vegan: { name: "Vegan" },
  jain: { name: "Jain" },
  eggless: { name: "Eggless" },
  "gluten-free": { name: "Gluten-free" },
  "dairy-free": { name: "Dairy-free" },
  "nut allergy": { name: "Nut allergy", allergy: true },
  "shellfish allergy": { name: "Shellfish allergy", allergy: true },
  halal: { name: "Halal" },
  "no beef": { name: "No beef" },
  "no pork": { name: "No pork" },
  diabetic: { name: "Diabetic-friendly" },
};

export const firstNameOf = (full: string): string => {
  const first = (full ?? "").trim().split(/\s+/)[0] ?? "";
  return first.length > 40 ? first.slice(0, 40) : first;
};

export function guestsWord(extra: number): string {
  return extra === 1 ? "1 guest" : `${extra} guests`;
}

export interface Confirmation {
  heading: string;
  lines: string[];
}

/** What the confirmation says after a saved answer. `until` is the close time already formatted in IST. */
export function confirmationFor(a: RsvpAnswer, until: string): Confirmation {
  const change = `You can change this until ${until}.`;
  if (a.optedOut) {
    return { heading: "Understood", lines: ["We will not email you about this event again, and we have not counted you in.", change] };
  }
  if (a.coming === "yes") {
    const party = a.extraSeats > 0 ? `coming with ${guestsWord(a.extraSeats)}` : "coming, on your own";
    const lines = [`Thank you. We have you down as ${party}. ${change}`];
    const needs = a.dietary.map((d) => (d.label === "other" ? (d.note ?? "something else for the kitchen") : (DIET_TEXT[d.label]?.name ?? d.label)) + (d.count > 1 ? ` (${d.count} people)` : ""));
    if (needs.length > 0) lines.push(`For the kitchen: ${needs.join(", ")}.`);
    return { heading: "You are down as coming", lines };
  }
  if (a.coming === "no") return { heading: "Thank you for letting us know", lines: [`Thank you. We have you down as not coming. We are sorry you cannot make it. ${change}`] };
  return { heading: "We have noted that", lines: [`Thank you. We have you down as not sure yet. We may send you one short email to check in. ${change}`] };
}
