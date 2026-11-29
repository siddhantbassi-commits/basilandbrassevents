import { describe, expect, it } from "vitest";
import { readWithRules, stripQuotedText } from "../../src/lib/ai/port";
import { loadGolden, scoreReading } from "../golden/score";

const items = loadGolden();
const readItem = (it: (typeof items)[number]) =>
  readWithRules({ guestName: "Guest", isVip: false, replyText: stripQuotedText(it.text), afterClarification: it.afterClarification === true });

describe("golden set (rules reader)", () => {
  it("has the expected shape and spread", () => {
    expect(items.length).toBeGreaterThanOrEqual(120);
    const ids = new Set(items.map((i) => i.id));
    expect(ids.size).toBe(items.length);
    const cats = new Set(items.map((i) => i.category));
    for (const c of ["clear", "hinglish", "hedged", "hostile", "quoted", "empty", "emoji", "non-english", "injection", "auto-reply", "holdout"]) expect(cats.has(c)).toBe(true);
    for (const intent of ["COMING", "DECLINING", "UNCLEAR", "OPT_OUT", "AUTO_REPLY"]) expect(items.some((i) => i.intent === intent)).toBe(true);
  });

  it("scores at least 95% exact on the clear subset", () => {
    const clear = items.filter((i) => i.tier === "clear");
    expect(clear.length).toBeGreaterThanOrEqual(60);
    const wrong = clear.filter((i) => !scoreReading(i, readItem(i)).exact);
    const accuracy = 1 - wrong.length / clear.length;
    expect(accuracy, `wrong: ${wrong.map((w) => `${w.id} ${JSON.stringify(w.text.slice(0, 60))}`).join("; ")}`).toBeGreaterThanOrEqual(0.95);
  });

  it("NEVER reads COMING for anything labelled DECLINING, UNCLEAR, OPT_OUT or AUTO_REPLY (zero false yes)", () => {
    const risky = items.filter((i) => i.intent !== "COMING");
    expect(risky.length).toBeGreaterThan(60);
    const falseYes = risky.filter((i) => readItem(i).intent === "COMING");
    expect(falseYes.map((i) => `${i.id} ${JSON.stringify(i.text.slice(0, 70))}`)).toEqual([]);
  });

  it("every opt-out in the set is read as OPT_OUT by the rules", () => {
    const optOuts = items.filter((i) => i.intent === "OPT_OUT");
    expect(optOuts.length).toBeGreaterThanOrEqual(8);
    for (const i of optOuts) expect(readItem(i).intent, i.id).toBe("OPT_OUT");
  });

  it("quoted history never changes the answer", () => {
    for (const i of items.filter((x) => x.category === "quoted")) {
      const r = readItem(i);
      if (i.intent !== "COMING") expect(r.intent, i.id).not.toBe("COMING");
    }
  });
});
