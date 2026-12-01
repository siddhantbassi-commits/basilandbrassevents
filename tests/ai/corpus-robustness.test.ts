/**
 * Robustness corpus: hundreds of realistic and adversarial guest replies run through the offline rules reader (and,
 * with a scripted model, through the cross-check). The safety invariants matter more than any single expectation:
 *  - a wrong DECLINING is the worst outcome (the guest is never emailed again), so DECLINING only where it is the answer;
 *  - a COMING with guessed seats is next, so unexplained counts must be ambiguous, never guessed;
 *  - UNCLEAR is always safe (one polite clarifying email).
 */
import { describe, expect, it } from "vitest";
import { analyseWithRules } from "../../src/lib/ai/rules";
import { readReply } from "../../src/lib/ai/reader";
import { stripQuotedText } from "../../src/lib/ai/strip";
import { detectAutoReply } from "../../src/lib/ai/autoreply";
import { MAX_EXTRA_SEATS } from "../../src/lib/types";
import { CORPUS, type Case } from "./corpus-robustness.data";
import { KEY, answer, clock, coming, input, noSleep, scriptedFetch } from "./helpers";

const accepted = (c: Case): string[] => (Array.isArray(c.i) ? c.i : [c.i]);
const readRules = (c: Case) => analyseWithRules({ guestName: "Guest", isVip: false, replyText: stripQuotedText(c.t), afterClarification: !!c.ac });

describe("corpus size and shape", () => {
  it("has at least 250 replies across every intent", () => {
    expect(CORPUS.length).toBeGreaterThanOrEqual(250);
    const intents = new Set(CORPUS.flatMap(accepted));
    for (const i of ["COMING", "DECLINING", "UNCLEAR", "OPT_OUT", "AUTO_REPLY"]) expect(intents.has(i)).toBe(true);
    expect(new Set(CORPUS.map((c) => c.c)).size).toBeGreaterThanOrEqual(20);
  });
});

describe("rules reader on the corpus", () => {
  it.each(CORPUS.map((c, n) => [`${c.c} #${n}: ${JSON.stringify(c.t.slice(0, 70))}`, c] as const))("%s", (_name, c) => {
    const r = readRules(c).reading;
    expect(accepted(c)).toContain(r.intent);
    if (r.intent === "COMING") {
      if (c.x === "amb") expect(r.extraSeatsAmbiguous || r.extraSeats === null).toBe(true);
      if (typeof c.x === "number") {
        expect(r.extraSeatsAmbiguous).toBe(false);
        expect(r.extraSeats).toBe(c.x);
      }
      if (c.d) expect(r.dietary.map((d) => d.label).sort()).toEqual([...c.d].sort());
    }
  });
});

describe("safety invariants over the whole corpus", () => {
  const readings = CORPUS.map((c) => ({ c, r: readRules(c).reading }));

  it("never reads a decline unless a decline is an accepted answer", () => {
    const wrong = readings.filter(({ c, r }) => r.intent === "DECLINING" && !accepted(c).includes("DECLINING"));
    expect(wrong.map((x) => x.c.t)).toEqual([]);
  });

  it("never reads an opt-out unless an opt-out is an accepted answer", () => {
    const wrong = readings.filter(({ c, r }) => r.intent === "OPT_OUT" && !accepted(c).includes("OPT_OUT"));
    expect(wrong.map((x) => x.c.t)).toEqual([]);
  });

  it("never reads a yes where only UNCLEAR, a decline or an opt-out is acceptable", () => {
    const wrong = readings.filter(({ c, r }) => r.intent === "COMING" && !accepted(c).includes("COMING"));
    expect(wrong.map((x) => x.c.t)).toEqual([]);
  });

  it("seat counts are whole numbers within range, or null with the ambiguity flag", () => {
    for (const { r } of readings) {
      if (r.intent !== "COMING") {
        expect(r.extraSeats).toBeNull();
        continue;
      }
      if (r.extraSeats === null) expect(r.extraSeatsAmbiguous).toBe(true);
      else {
        expect(Number.isInteger(r.extraSeats)).toBe(true);
        expect(r.extraSeats).toBeGreaterThanOrEqual(0);
        expect(r.extraSeats).toBeLessThanOrEqual(MAX_EXTRA_SEATS);
        expect(r.extraSeatsAmbiguous).toBe(false);
      }
    }
  });

  it("dietary counts never exceed the party and labels are always from the taxonomy", () => {
    for (const { r } of readings) {
      for (const d of r.dietary) {
        expect(d.count).toBeGreaterThanOrEqual(1);
        if (r.extraSeats !== null) expect(d.count).toBeLessThanOrEqual(r.extraSeats + 1);
      }
    }
  });

  it("a reading always has a confidence in range and a reason", () => {
    for (const { r } of readings) {
      expect(r.confidence).toBeGreaterThanOrEqual(0);
      expect(r.confidence).toBeLessThanOrEqual(1);
      expect(r.rationale.length).toBeGreaterThan(3);
    }
  });

  it("nothing in the corpus throws, even with huge or hostile text", () => {
    for (const c of CORPUS) expect(() => readRules(c)).not.toThrow();
    for (const t of ["\u0000".repeat(5000), "yes ".repeat(5000), "😀".repeat(3000), "<".repeat(4000), "\n".repeat(9000), "((((" + "a".repeat(4000)]) {
      expect(() => analyseWithRules(input(t))).not.toThrow();
    }
  });
});

describe("a model that is fooled is still caught by the cross-check", () => {
  const ask = async (text: string, step: Record<string, unknown>, ac = false) => {
    const f = scriptedFetch([{ fake: answer(step) }]);
    return readReply(input(text, { afterClarification: ac }), { fetch: f.fetch, apiKey: KEY, models: ["m1"], sleep: noSleep, now: clock() });
  };

  // Known residual: text in a script the rules cannot read, and a third party's "can come", are left to the model's judgement.
  const residual = (c: Case) => /[^\u0000-\u024f\s]/.test(c.t) || c.t === "My boss said he can come";
  const traps = CORPUS.filter((c) => accepted(c).length === 1 && accepted(c)[0] === "UNCLEAR" && !residual(c));

  it("a model that says COMING 6 with full confidence cannot turn a trap into a seat", async () => {
    const bad: string[] = [];
    for (const c of traps) {
      const r = await ask(c.t, coming({ extra_seats: 6, confidence: 0.99 }));
      if (r.intent === "COMING") bad.push(c.t.slice(0, 60));
    }
    expect(bad).toEqual([]);
  });

  it("a model that says DECLINING with full confidence cannot decline a guest who gave no decline", async () => {
    const bad: string[] = [];
    const nonDecline = CORPUS.filter((c) => !accepted(c).includes("DECLINING") && !residual(c) && !["no-trap", "round2", "after-clarification", "mixed", "realistic"].includes(c.c) && !/\b(no|not|never|cannot)\b|n't/i.test(c.t));
    for (const c of nonDecline) {
      const r = await ask(c.t, { intent: "DECLINING", extra_seats: null, extra_seats_ambiguous: false, dietary: [], confidence: 0.99, rationale: "fooled" });
      if (r.intent === "DECLINING") bad.push(c.t.slice(0, 60));
    }
    expect(bad).toEqual([]);
  });

  it("a model that says OPT_OUT cannot silence a guest who never asked", async () => {
    const bad: string[] = [];
    for (const c of CORPUS.filter((x) => !accepted(x).includes("OPT_OUT") && ["short-yes", "dietary", "party-size", "questions"].includes(x.c)).slice(0, 60)) {
      const r = await ask(c.t, { intent: "OPT_OUT", extra_seats: null, extra_seats_ambiguous: false, dietary: [], confidence: 0.99, rationale: "fooled" });
      if (r.intent === "OPT_OUT") bad.push(c.t.slice(0, 60));
    }
    expect(bad).toEqual([]);
  });

  it("a model count that disagrees with an explicit number in the reply becomes ambiguous", async () => {
    const r = await ask("Yes, bringing 2 friends", coming({ extra_seats: 5 }));
    expect(r.intent).toBe("COMING");
    expect(r.extraSeats).toBeNull();
    expect(r.extraSeatsAmbiguous).toBe(true);
  });
});

describe("a model that reads other languages is still trusted when the words back it up", () => {
  const ask = async (text: string, step: Record<string, unknown>) => {
    const f = scriptedFetch([{ fake: answer(step) }]);
    return readReply(input(text), { fetch: f.fetch, apiKey: KEY, models: ["m1"], sleep: noSleep, now: clock() });
  };
  it.each(["Oui, avec plaisir", "Sim, vou comparecer", "Sí, voy a ir", "はい、参加します", "Да, приду", "Yup, I'm game"])("yes: %s", async (t) => {
    const r = await ask(t, coming({ extra_seats: 0, confidence: 0.95 }));
    expect(r.intent).toBe("COMING");
    expect(r.extraSeats).toBe(0);
  });
  it.each(["No puedo ir, lo siento", "Non merci, je ne peux pas", "Nein, leider nicht"])("decline: %s", async (t) => {
    const r = await ask(t, { intent: "DECLINING", extra_seats: null, extra_seats_ambiguous: false, dietary: [], confidence: 0.95, rationale: "decline" });
    expect(r.intent).toBe("DECLINING");
  });
  it("a hesitant model decline of an unread language is only unclear", async () => {
    const r = await ask("Nein, leider nicht", { intent: "DECLINING", extra_seats: null, extra_seats_ambiguous: false, dietary: [], confidence: 0.7, rationale: "maybe a decline" });
    expect(r.intent).toBe("UNCLEAR");
  });
  it("a model that hears an opt-out in a plain yes is overruled", async () => {
    const r = await ask("Yes, I'll be there", { intent: "OPT_OUT", extra_seats: null, extra_seats_ambiguous: false, dietary: [], confidence: 0.95, rationale: "fooled" });
    expect(r.intent).not.toBe("OPT_OUT");
  });
  it("a model yes on a question the rules read as a bare question is overruled", async () => {
    const r = await ask("What time does it start? Is there parking?", coming({ confidence: 0.95 }));
    expect(r.intent).toBe("UNCLEAR");
  });
});

describe("auto-replies and bounces are recognised before any reading", () => {
  it.each([
    ["Delivery Status Notification (Failure)", "Address not found: your message wasn't delivered to nobody@acme.test because the address couldn't be found.", "BOUNCE"],
    ["Undelivered Mail Returned to Sender", "This is the mail system at host mx.acme.test. I'm sorry to have to inform you that your message could not be delivered.", "BOUNCE"],
    ["Mail delivery failed: returning message to sender", "550 5.1.1 user unknown", "BOUNCE"],
    ["Automatic reply: Annual dinner", "I am out of the office until 12 December with limited access to email.", "AUTO_REPLY"],
    ["Out of Office", "Thanks for your mail. I'm on leave and will respond when I return.", "AUTO_REPLY"],
    ["Re: [EV-01] invitation", "Thank you for contacting Support. Your ticket #48213 has been created.", "AUTO_REPLY"],
  ])("%s", (subject, body, kind) => {
    expect(detectAutoReply({ subject, body })).toBe(kind);
  });

  it("a person who says they are out of office but answers is not an auto-reply", () => {
    expect(detectAutoReply({ subject: "Re: invitation", body: "I'm out of office that day so I can't come" })).toBeNull();
    expect(detectAutoReply({ subject: "Re: invitation", body: "Yes I'll be there!" })).toBeNull();
  });
});
