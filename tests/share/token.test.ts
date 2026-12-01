import { describe, expect, it } from "vitest";
import { makeRsvpToken, verifyRsvpToken } from "@/lib/rsvp/token";
import { VIEW_SIG_CHARS, VIEW_TOKEN_MAX_CHARS, deriveViewSecret, makeViewToken, verifyViewToken, viewUrlFor } from "@/lib/share/token";

const RUN = "6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11";
const OTHER = "11111111-2222-4333-8444-555555555555";
const S = "s3cret-for-tests";

describe("view token", () => {
  it("round-trips and names the run only", () => {
    const t = makeViewToken(S, RUN)!;
    expect(t).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/);
    expect(verifyViewToken(S, t)).toBe(RUN);
    expect(Buffer.from(t.split(".")[0]!, "base64url").toString()).toBe(RUN);
  });
  it("is deterministic and different for different runs", () => {
    expect(makeViewToken(S, RUN)).toBe(makeViewToken(S, RUN));
    expect(makeViewToken(S, RUN)).not.toBe(makeViewToken(S, OTHER));
    expect(makeViewToken(S, RUN.toUpperCase())).toBe(makeViewToken(S, RUN));
  });
  it("refuses a wrong secret, no secret, junk and unusable run ids", () => {
    const t = makeViewToken(S, RUN)!;
    expect(verifyViewToken("other", t)).toBeNull();
    expect(verifyViewToken(null, t)).toBeNull();
    expect(verifyViewToken("", t)).toBeNull();
    expect(makeViewToken(null, RUN)).toBeNull();
    expect(makeViewToken(S, "not-a-uuid")).toBeNull();
    for (const bad of [undefined, null, 5, {}, "", "abc", "a.b", `${t}.x`, "x".repeat(VIEW_TOKEN_MAX_CHARS + 1)]) expect(verifyViewToken(S, bad)).toBeNull();
  });
  it("refuses tampering with the body or the signature", () => {
    const [body, sig] = makeViewToken(S, RUN)!.split(".") as [string, string];
    const otherBody = Buffer.from(OTHER).toString("base64url");
    expect(verifyViewToken(S, `${otherBody}.${sig}`)).toBeNull();
    const flip = (s: string, i: number) => s.slice(0, i) + (s[i] === "A" ? "B" : "A") + s.slice(i + 1);
    for (let i = 0; i < VIEW_SIG_CHARS; i++) expect(verifyViewToken(S, `${body}.${flip(sig, i)}`)).toBeNull();
    expect(verifyViewToken(S, `${body}.${sig.slice(0, -1)}`)).toBeNull();
    expect(verifyViewToken(S, `${body}=.${sig}`)).toBeNull();
    expect(verifyViewToken(S, ` ${body}.${sig}`)).toBeNull();
  });
  it("an RSVP token never opens a view, and a view token never opens an RSVP page (same secret)", () => {
    const rsvp = makeRsvpToken(S, RUN, "G001")!;
    const view = makeViewToken(S, RUN)!;
    expect(verifyViewToken(S, rsvp)).toBeNull();
    expect(verifyRsvpToken(S, view)).toBeNull();
    // even a hand-built RSVP-style token over just the run id, signed by the RSVP scheme, is refused
    const forged = makeRsvpToken(S, RUN, "x")!;
    expect(verifyViewToken(S, forged)).toBeNull();
    // and a view signature grafted onto an RSVP body is refused both ways
    const [rb] = rsvp.split(".") as [string];
    const [vb, vs] = view.split(".") as [string, string];
    expect(verifyViewToken(S, `${rb}.${vs}`)).toBeNull();
    expect(verifyRsvpToken(S, `${vb}.${rsvp.split(".")[1]}`)).toBeNull();
  });
  it("uses the RSVP secret derivation", () => {
    expect(deriveViewSecret("direct", "cron")).toBe("direct");
    expect(deriveViewSecret(null, "cron")).toMatch(/^[0-9a-f]{64}$/);
    expect(deriveViewSecret(null, null)).toBeNull();
    expect(deriveViewSecret("  ", "")).toBeNull();
  });
  it("builds the url only with an absolute base and a secret", () => {
    const t = makeViewToken(S, RUN)!;
    expect(viewUrlFor("https://x.app/", S, RUN)).toBe(`https://x.app/view/${t}`);
    expect(viewUrlFor("", S, RUN)).toBeNull();
    expect(viewUrlFor("x.app", S, RUN)).toBeNull();
    expect(viewUrlFor("https://x.app", null, RUN)).toBeNull();
    expect(viewUrlFor("https://x.app", S, "nope")).toBeNull();
  });
});
