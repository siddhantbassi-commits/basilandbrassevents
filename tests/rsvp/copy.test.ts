import { describe, expect, it } from "vitest";
import { confirmationFor, firstNameOf, guestsWord } from "@/components/rsvp/copy";

const UNTIL = "11:51 pm IST on 29 Nov";
describe("guest page wording", () => {
  it("says what we have down, and until when they can change it", () => {
    expect(confirmationFor({ coming: "yes", extraSeats: 1, dietary: [], optedOut: false }, UNTIL).lines[0]).toBe(`Thank you. We have you down as coming with 1 guest. You can change this until ${UNTIL}.`);
    expect(confirmationFor({ coming: "yes", extraSeats: 3, dietary: [], optedOut: false }, UNTIL).lines[0]).toContain("coming with 3 guests");
    expect(confirmationFor({ coming: "yes", extraSeats: 0, dietary: [], optedOut: false }, UNTIL).lines[0]).toContain("coming, on your own");
    expect(confirmationFor({ coming: "no", extraSeats: 0, dietary: [], optedOut: false }, UNTIL).lines[0]).toContain("not coming");
    expect(confirmationFor({ coming: "unsure", extraSeats: 0, dietary: [], optedOut: false }, UNTIL).lines[0]).toContain("not sure yet");
    const stop = confirmationFor({ coming: "no", extraSeats: 0, dietary: [], optedOut: true }, UNTIL);
    expect(stop.lines.join(" ")).toMatch(/will not email you about this event again/);
  });
  it("lists the kitchen's needs with counts and the guest's own words, as text", () => {
    const c = confirmationFor({ coming: "yes", extraSeats: 2, optedOut: false, dietary: [{ label: "vegan", count: 2 }, { label: "nut allergy", count: 1 }, { label: "other", count: 1, note: "no onions" }] }, UNTIL);
    expect(c.lines[1]).toBe("For the kitchen: Vegan (2 people), Nut allergy, no onions.");
  });
  it("first names and plurals", () => {
    expect(firstNameOf("  Neha   Joshi ")).toBe("Neha");
    expect(firstNameOf("")).toBe("");
    expect(firstNameOf("x".repeat(100)).length).toBe(40);
    expect(guestsWord(1)).toBe("1 guest");
    expect(guestsWord(2)).toBe("2 guests");
  });
});
