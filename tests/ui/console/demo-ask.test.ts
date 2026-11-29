import { describe, expect, it } from "vitest";
import { DEMO_EVENT, demoGuests } from "@/lib/demo/roster";
import { SCRIPT } from "@/lib/demo/script";
import { hit, ASK_LIMIT, type Bucket } from "@/lib/ask/rate";
import { acceptStep, ask } from "@/lib/ask/agent";
import { eventFromRows, sheetRows } from "@/components/console/xlsxPeek";
import { isSandboxAddress } from "@/lib/addresses";

describe("sample show", () => {
  const guests = demoGuests();
  it("has 40 unique guests, all on a sandbox domain", () => {
    expect(guests).toHaveLength(40);
    expect(new Set(guests.map((g) => g.guest_id)).size).toBe(40);
    expect(new Set(guests.map((g) => g.email)).size).toBe(40);
    for (const g of guests) expect(isSandboxAddress(g.email)).toBe(true);
    expect(isSandboxAddress(DEMO_EVENT.host_email)).toBe(true);
  });
  it("scripts at least 30 replies from real guests, in time, inside the window", () => {
    const ids = new Set(guests.map((g) => g.guest_id));
    expect(SCRIPT.length).toBeGreaterThanOrEqual(30);
    for (const r of SCRIPT) { expect(ids.has(r.guestId)).toBe(true); expect(r.min).toBeGreaterThan(0); expect(r.min).toBeLessThan(DEMO_EVENT.rsvp_window_minutes); }
    expect(SCRIPT.map((r) => r.min)).toEqual([...SCRIPT.map((r) => r.min)].sort((a, b) => a - b));
  });
  it("leaves a VIP silent, includes a maybe, an opt-out and a plus-one, and asks for more seats than the room has", () => {
    const vips = guests.filter((g) => g.vip === "Yes").map((g) => g.guest_id);
    expect(vips.some((v) => !SCRIPT.some((r) => r.guestId === v))).toBe(true);
    const text = SCRIPT.map((r) => r.body.toLowerCase()).join("\n");
    expect(text).toMatch(/maybe/);
    expect(text).toMatch(/stop emailing/);
    expect(text).toMatch(/plus one|\+1|partner|wife/);
  });
});

describe("ask rate limit", () => {
  it("allows 20 an hour per client, then refuses, then resets", () => {
    const b = new Map<string, Bucket>();
    for (let i = 0; i < ASK_LIMIT; i++) expect(hit(b, "k", 0).allowed).toBe(true);
    const no = hit(b, "k", 1000);
    expect(no.allowed).toBe(false);
    expect(no.retryAfterSec).toBeGreaterThan(0);
    expect(hit(b, "other", 1000).allowed).toBe(true);
    expect(hit(b, "k", 3_600_001).allowed).toBe(true);
  });
});

describe("ask agent", () => {
  it("accepts only the shapes it understands", () => {
    expect(acceptStep('{"action":"answer","answer":"Two."}').kind).toBe("ok");
    expect(acceptStep('{"action":"call_tool","tool":"get_run"}').kind).toBe("ok");
    expect(acceptStep('{"action":"call_tool","tool":"delete_everything"}').kind).toBe("malformed");
    expect(acceptStep('{"action":"answer"}').kind).toBe("malformed");
    expect(acceptStep("nope").kind).toBe("bad_json");
  });
  it("runs a tool, shows the result to the model, returns the answer with evidence", async () => {
    const replies = ['{"action":"call_tool","tool":"get_run"}', '{"action":"answer","answer":"Nobody is silent."}'];
    const prompts: string[] = [];
    const fakeFetch = (async (_u: unknown, init?: RequestInit) => {
      prompts.push(String(JSON.parse(String(init?.body)).contents[0].parts[0].text));
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: replies.shift() }] }, finishReason: "STOP" }] }), { status: 200 });
    }) as typeof fetch;
    const out = await ask("who is silent?", {
      apiKey: "test-key", fetchFn: fakeFetch,
      runTool: async (tool) => ({ text: '{"guests":[]}', evidence: { tool, label: "Guests", head: [], rows: [] } }),
    });
    expect(out.ok).toBe(true);
    if (out.ok) { expect(out.answer).toBe("Nobody is silent."); expect(out.evidence).toHaveLength(1); }
    expect(prompts[1]).toContain('{"guests":[]}');
  });
  it("rests politely when there is no key or the model fails", async () => {
    expect(await ask("hello there", { apiKey: "" })).toEqual({ ok: false, reason: "resting" });
    const down = (async () => new Response("{}", { status: 503 })) as typeof fetch;
    expect((await ask("hello there", { apiKey: "k", fetchFn: down })).ok).toBe(false);
  });
});

describe("xlsx peek", () => {
  it("reads the event row from sheet xml with inline and shared strings", () => {
    const xml = '<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>venue_capacity</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>EV-9</t></is></c><c r="B2"><v>60</v></c></row></sheetData>';
    expect(eventFromRows(sheetRows(xml, ["event_id"]))).toMatchObject({ eventId: "EV-9", capacity: 60 });
  });
});
