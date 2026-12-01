import { describe, expect, it } from "vitest";
import { parseRsvpForm, readingFromForm, sanitiseOther, summariseRsvp, type CleanRsvp } from "@/lib/rsvp/form";

const ok = (input: unknown): CleanRsvp => {
  const r = parseRsvpForm(input);
  if (!r.ok) throw new Error(JSON.stringify(r.errors));
  return r.value;
};

describe("parseRsvpForm (strict)", () => {
  it("accepts the three answers and produces per-person dietary counts", () => {
    expect(ok({ coming: "yes", extraSeats: 1, dietary: ["vegetarian"] })).toEqual({ coming: "yes", stop: false, extraSeats: 1, dietary: [{ label: "vegetarian", count: 1 }] });
    expect(ok({ coming: "no", extraSeats: 0, dietary: [] })).toMatchObject({ coming: "no", extraSeats: 0, dietary: [] });
    expect(ok({ coming: "unsure", extraSeats: 0, dietary: [] })).toMatchObject({ coming: "unsure" });
  });

  it("rejects anything outside the contract with a plain message and never throws", () => {
    const bad: unknown[] = [
      null, undefined, "yes", 5, [], {},
      { coming: "maybe", extraSeats: 0, dietary: [] },
      { coming: "yes", extraSeats: 7, dietary: [] },
      { coming: "yes", extraSeats: -1, dietary: [] },
      { coming: "yes", extraSeats: 1.5, dietary: [] },
      { coming: "yes", extraSeats: "1", dietary: [] },
      { coming: "yes", extraSeats: 0, dietary: ["pizza"] },
      { coming: "yes", extraSeats: 0, dietary: "vegan" },
      { coming: "yes", extraSeats: 0, dietary: [], extra: true },
      { coming: "yes", extraSeats: 0, dietary: [], other: "x".repeat(600) },
      { coming: "yes", extraSeats: 0, dietary: [], stop: "yes" },
      { coming: "yes", extraSeats: 0, dietary: ["vegan"], dietaryCounts: { vegan: 0 } },
      { coming: "yes", extraSeats: 0, dietary: ["vegan"], dietaryCounts: { pizza: 1 } },
    ];
    for (const b of bad) {
      const r = parseRsvpForm(b);
      expect(r.ok, JSON.stringify(b)).toBe(false);
      if (!r.ok) {
        expect(r.errors.length).toBeGreaterThan(0);
        for (const e of r.errors) expect(e.message).toMatch(/\S/);
      }
    }
  });

  it("never echoes unknown input back in an error message", () => {
    const r = parseRsvpForm({ coming: "yes", extraSeats: 0, dietary: [], "<script>alert(1)</script>": 1 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(JSON.stringify(r.errors)).not.toContain("script");
  });

  it("ignores extras and dietary when the guest is not coming, and stop wins over everything", () => {
    expect(ok({ coming: "no", extraSeats: 3, dietary: ["vegan"], other: "nuts" })).toMatchObject({ extraSeats: 0, dietary: [] });
    expect(ok({ coming: "unsure", extraSeats: 2, dietary: ["vegan"] })).toMatchObject({ extraSeats: 0, dietary: [] });
    expect(ok({ coming: "yes", extraSeats: 2, dietary: ["vegan"], stop: true })).toMatchObject({ stop: true, extraSeats: 0, dietary: [] });
  });

  it("counts people per requirement: default 1, never more than the party, duplicates folded, taxonomy order", () => {
    const v = ok({ coming: "yes", extraSeats: 2, dietary: ["vegan", "vegan", "halal", "vegetarian"], dietaryCounts: { vegan: 3, halal: 6 } });
    expect(v.dietary).toEqual([{ label: "vegetarian", count: 1 }, { label: "vegan", count: 3 }, { label: "halal", count: 3 }]);
    expect(ok({ coming: "yes", extraSeats: 0, dietary: ["vegan"], dietaryCounts: { vegan: 4 } }).dietary).toEqual([{ label: "vegan", count: 1 }]);
  });

  it("turns the free text into an 'other' item, sanitised, and a bare 'other' tick into an item without a note", () => {
    const v = ok({ coming: "yes", extraSeats: 0, dietary: ["nut allergy"], other: "  <b>No   onions</b>\n\t=cmd| please‮  " });
    const other = v.dietary.find((d) => d.label === "other");
    expect(other?.note).toBe("b No onions /b =cmd| please");
    expect(other?.note).not.toMatch(/[<>‮\n\t]/);
    expect(ok({ coming: "yes", extraSeats: 0, dietary: ["other"] }).dietary).toEqual([{ label: "other", count: 1 }]);
    expect(ok({ coming: "yes", extraSeats: 0, dietary: [], other: "   " }).dietary).toEqual([]);
  });
});

describe("sanitiseOther", () => {
  it("cuts to 120 characters by code point and tolerates junk", () => {
    expect(Array.from(sanitiseOther("é".repeat(300))).length).toBe(120);
    expect(sanitiseOther("😀".repeat(300))).toBe("😀".repeat(120));
    expect(sanitiseOther(42)).toBe("");
    expect(sanitiseOther(undefined)).toBe("");
  });
});

describe("readingFromForm and summariseRsvp", () => {
  const clean = (input: unknown) => ok(input);
  it("maps each answer to the intent an email answer would have, with confidence 1 and source api", () => {
    const yes = readingFromForm(clean({ coming: "yes", extraSeats: 2, dietary: ["vegan"] }));
    expect(yes).toMatchObject({ intent: "COMING", extraSeats: 2, extraSeatsAmbiguous: false, confidence: 1, source: "api", rationale: "Answered on the web form", dietary: [{ label: "vegan", count: 1 }] });
    expect(readingFromForm(clean({ coming: "no", extraSeats: 0, dietary: [] }))).toMatchObject({ intent: "DECLINING", extraSeats: null, dietary: [] });
    expect(readingFromForm(clean({ coming: "unsure", extraSeats: 0, dietary: [] }))).toMatchObject({ intent: "UNCLEAR", confidence: 1 });
    expect(readingFromForm(clean({ coming: "yes", extraSeats: 1, dietary: ["vegan"], stop: true }))).toMatchObject({ intent: "OPT_OUT", extraSeats: null, dietary: [] });
  });

  it("writes a readable one-line summary", () => {
    expect(summariseRsvp(clean({ coming: "yes", extraSeats: 1, dietary: ["vegetarian"] }))).toBe("Web form: coming, 1 extra, vegetarian x1");
    expect(summariseRsvp(clean({ coming: "yes", extraSeats: 0, dietary: [] }))).toBe("Web form: coming, alone");
    expect(summariseRsvp(clean({ coming: "yes", extraSeats: 2, dietary: ["vegan", "nut allergy"], dietaryCounts: { vegan: 2 }, other: "no onions" }))).toBe('Web form: coming, 2 extra, vegan x2, nut allergy x1, other "no onions" x1');
    expect(summariseRsvp(clean({ coming: "no", extraSeats: 0, dietary: [] }))).toBe("Web form: not coming");
    expect(summariseRsvp(clean({ coming: "unsure", extraSeats: 0, dietary: [] }))).toBe("Web form: not sure yet");
    expect(summariseRsvp(clean({ coming: "yes", extraSeats: 0, dietary: [], stop: true }))).toBe("Web form: please do not contact me again");
  });
});
