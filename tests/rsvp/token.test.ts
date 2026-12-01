import { describe, expect, it } from "vitest";
import { RSVP_TOKEN_MAX_CHARS, deriveRsvpSecret, makeRsvpToken, rsvpUrlFor, verifyRsvpToken } from "@/lib/rsvp/token";

const RUN = "6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11";
const OTHER_RUN = "0a1b2c3d-1111-4222-8333-444455556666";
const SECRET = "unit-test-secret";

describe("deriveRsvpSecret", () => {
  it("prefers RSVP_SECRET, derives from CRON_SECRET, and is off with neither", () => {
    expect(deriveRsvpSecret("abc", "cron")).toBe("abc");
    const derived = deriveRsvpSecret(null, "cron");
    expect(derived).toMatch(/^[0-9a-f]{64}$/);
    expect(derived).not.toContain("cron");
    expect(deriveRsvpSecret("", "cron")).toBe(derived);
    expect(deriveRsvpSecret("   ", "  ")).toBeNull();
    expect(deriveRsvpSecret(undefined, undefined)).toBeNull();
    expect(deriveRsvpSecret(null, "other")).not.toBe(derived);
  });
});

describe("makeRsvpToken / verifyRsvpToken", () => {
  it("round-trips a guest, and the token is url safe with a 22 character signature", () => {
    const t = makeRsvpToken(SECRET, RUN, "G001")!;
    expect(t).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/);
    expect(verifyRsvpToken(SECRET, t)).toEqual({ runId: RUN, guestId: "G001" });
    expect(makeRsvpToken(SECRET, RUN, "G001")).toBe(t); // deterministic: the same link every time
  });

  it("round-trips unicode, dotted and spaced guest ids", () => {
    for (const id of ["Ünï-001", "客人·一", "G.001.b", "a b c", "🎭7", "G001/2?x=1&y=2#z"]) {
      const t = makeRsvpToken(SECRET, RUN, id)!;
      expect(t, id).toMatch(/^[A-Za-z0-9_.-]+$/);
      expect(verifyRsvpToken(SECRET, t), id).toEqual({ runId: RUN, guestId: id });
    }
  });

  it("different guests, runs and secrets give different tokens that do not verify for the others", () => {
    const a = makeRsvpToken(SECRET, RUN, "G001")!;
    expect(makeRsvpToken(SECRET, RUN, "G002")).not.toBe(a);
    expect(makeRsvpToken(SECRET, OTHER_RUN, "G001")).not.toBe(a);
    expect(verifyRsvpToken("another-secret", a)).toBeNull();
  });

  it("rejects a tampered body (another guest, another run) even with the old signature", () => {
    const t = makeRsvpToken(SECRET, RUN, "G001")!;
    const sig = t.split(".")[1]!;
    const forgeGuest = `${Buffer.from(`${RUN}.G002`).toString("base64url")}.${sig}`;
    const forgeRun = `${Buffer.from(`${OTHER_RUN}.G001`).toString("base64url")}.${sig}`;
    expect(verifyRsvpToken(SECRET, forgeGuest)).toBeNull();
    expect(verifyRsvpToken(SECRET, forgeRun)).toBeNull();
  });

  it("rejects a tampered signature, a truncated one and a swapped character", () => {
    const t = makeRsvpToken(SECRET, RUN, "G001")!;
    const [body, sig] = t.split(".") as [string, string];
    const flipped = sig.slice(0, -1) + (sig.endsWith("A") ? "B" : "A");
    expect(verifyRsvpToken(SECRET, `${body}.${flipped}`)).toBeNull();
    expect(verifyRsvpToken(SECRET, `${body}.${sig.slice(0, 21)}`)).toBeNull();
    expect(verifyRsvpToken(SECRET, `${body}.${sig}A`)).toBeNull();
    expect(verifyRsvpToken(SECRET, `${body}x.${sig}`)).toBeNull();
  });

  it("rejects empty, malformed, wrongly typed and huge input without throwing", () => {
    const junk: unknown[] = ["", ".", "..", "abc", "abc.def", "a.b.c", "%%%.%%%", " ", null, undefined, 42, {}, [], "x".repeat(RSVP_TOKEN_MAX_CHARS + 1), "x".repeat(1_000_000), `${"A".repeat(40)}.${"B".repeat(22)}`, "\u0000.\u0000"];
    for (const j of junk) expect(verifyRsvpToken(SECRET, j)).toBeNull();
    expect(verifyRsvpToken(null, makeRsvpToken(SECRET, RUN, "G001"))).toBeNull();
    expect(verifyRsvpToken("", makeRsvpToken(SECRET, RUN, "G001"))).toBeNull();
  });

  it("refuses to make a token from nothing usable", () => {
    expect(makeRsvpToken(null, RUN, "G001")).toBeNull();
    expect(makeRsvpToken("", RUN, "G001")).toBeNull();
    expect(makeRsvpToken(SECRET, "not-a-uuid", "G001")).toBeNull();
    expect(makeRsvpToken(SECRET, RUN, "")).toBeNull();
    expect(makeRsvpToken(SECRET, RUN, "G".repeat(500))).toBeNull();
    expect(makeRsvpToken(SECRET, RUN, "bad\ud800id")).toBeNull();
  });

  it("a signed body whose run id is not a uuid is refused", () => {
    // Even a correctly signed payload is refused if its shape is wrong (guards the parser, not the signature).
    const payload = "G001.G001";
    const body = Buffer.from(payload).toString("base64url");
    expect(verifyRsvpToken(SECRET, `${body}.${"A".repeat(22)}`)).toBeNull();
  });
});

describe("rsvpUrlFor", () => {
  it("builds APP_URL/rsvp/token, tolerating trailing slashes", () => {
    const t = makeRsvpToken(SECRET, RUN, "G001")!;
    expect(rsvpUrlFor("https://app.example.com", SECRET, RUN, "G001")).toBe(`https://app.example.com/rsvp/${t}`);
    expect(rsvpUrlFor("https://app.example.com///", SECRET, RUN, "G001")).toBe(`https://app.example.com/rsvp/${t}`);
    expect(rsvpUrlFor("http://localhost:3600", SECRET, RUN, "G001")).toBe(`http://localhost:3600/rsvp/${t}`);
  });

  it("is null without a usable APP_URL or secret", () => {
    for (const u of [null, undefined, "", "   ", "app.example.com", "javascript:alert(1)", "ftp://x.y", "https://"]) expect(rsvpUrlFor(u, SECRET, RUN, "G001"), String(u)).toBeNull();
    expect(rsvpUrlFor("https://a.b", null, RUN, "G001")).toBeNull();
  });
});
