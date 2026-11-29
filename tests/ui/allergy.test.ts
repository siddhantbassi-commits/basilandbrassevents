import { describe, expect, it } from "vitest";
import type { GuestRow } from "@/lib/types";
import { allergyParties, allergyTotals, isAllergyItem } from "@/lib/allergy";

const row = (o: Partial<GuestRow>): GuestRow => ({
  guestId: "G1", name: "A", email: "a@example.com", vip: false, status: "ATTENDING", seats: 1, requestedSeats: 1, phase: "COMING",
  reason: "", silentVip: false, dietary: [], decidedAt: 1, plusOneUnknown: false, bounced: false, ...o,
});

describe("allergy flagging", () => {
  it("recognises allergen labels and allergy notes, not preferences", () => {
    expect(isAllergyItem({ label: "nut allergy", count: 1 })).toBe(true);
    expect(isAllergyItem({ label: "shellfish allergy", count: 1 })).toBe(true);
    expect(isAllergyItem({ label: "other", count: 1, note: "allergic to sesame" })).toBe(true);
    expect(isAllergyItem({ label: "vegetarian", count: 1 })).toBe(false);
    expect(isAllergyItem({ label: "other", count: 1, note: "likes spicy food" })).toBe(false);
  });
  it("lists only seated parties with allergies and totals people per allergy", () => {
    const rows = [
      row({ guestId: "G1", dietary: [{ label: "nut allergy", count: 2 }], seats: 3 }),
      row({ guestId: "G2", dietary: [{ label: "vegan", count: 1 }] }),
      row({ guestId: "G3", status: "WAITLISTED", seats: 0, dietary: [{ label: "nut allergy", count: 1 }] }),
      row({ guestId: "G4", dietary: [{ label: "other", count: 1, note: "egg allergy" }] }),
    ];
    expect(allergyParties(rows).map((p) => p.guestId)).toEqual(["G1", "G4"]);
    expect(allergyTotals(rows)).toEqual([{ label: "egg allergy", count: 1 }, { label: "nut allergy", count: 2 }]);
  });
});
