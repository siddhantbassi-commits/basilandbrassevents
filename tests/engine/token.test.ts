import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { makeReplyAddress, parseReplyToken } from "@/lib/engine/api";

describe("makeReplyAddress", () => {
  it("builds the plus-address", () => {
    expect(makeReplyAddress("basilbrass@gmail.com", "3f9ab1", 12)).toBe("basilbrass+k3f9ab1-12@gmail.com");
  });

  it("replaces an existing plus tag and keeps the domain", () => {
    expect(makeReplyAddress("desk+old@example.com", "abc123", 1)).toBe("desk+kabc123-1@example.com");
  });

  it("lowercases the short code and trims the base", () => {
    expect(makeReplyAddress("  Desk@Example.com ", "ABC123", 7)).toBe("Desk+kabc123-7@Example.com");
  });

  it("refuses nonsense instead of building an address that cannot be matched", () => {
    expect(() => makeReplyAddress("no-at-sign", "abc123", 1)).toThrow();
    expect(() => makeReplyAddress("@example.com", "abc123", 1)).toThrow();
    expect(() => makeReplyAddress("a@", "abc123", 1)).toThrow();
    expect(() => makeReplyAddress("a@b.com", "bad code!", 1)).toThrow();
    expect(() => makeReplyAddress("a@b.com", "abc123", 0)).toThrow();
    expect(() => makeReplyAddress("a@b.com", "abc123", 1.5)).toThrow();
  });
});

describe("parseReplyToken", () => {
  const addr = makeReplyAddress("basilbrass@gmail.com", "3f9ab1", 12);

  it("round-trips an address", () => {
    expect(parseReplyToken(addr)).toEqual({ shortCode: "3f9ab1", guestIdx: 12 });
  });

  it("reads the example in the contract (a 5-character code)", () => {
    expect(parseReplyToken("basilbrass+k3f9ab-12@gmail.com")).toEqual({ shortCode: "3f9ab", guestIdx: 12 });
  });

  it("finds it inside header values and display names", () => {
    expect(parseReplyToken(`Basil & Brass <${addr}>`)).toEqual({ shortCode: "3f9ab1", guestIdx: 12 });
    expect(parseReplyToken(`"Basil" <other@x.com>, ${addr}`)).toEqual({ shortCode: "3f9ab1", guestIdx: 12 });
    expect(parseReplyToken(`for <${addr}>; Wed, 29 Nov 2026`)).toEqual({ shortCode: "3f9ab1", guestIdx: 12 });
  });

  it("is tolerant of case", () => {
    expect(parseReplyToken(addr.toUpperCase())).toEqual({ shortCode: "3f9ab1", guestIdx: 12 });
    expect(parseReplyToken("BasilBrass+K3F9AB1-12@Gmail.com")).toEqual({ shortCode: "3f9ab1", guestIdx: 12 });
  });

  it("finds a reference in subject or body text, with surrounding punctuation", () => {
    expect(parseReplyToken("Re: [EV-01] Annual Client Dinner (ref k3f9ab1-12)")).toEqual({ shortCode: "3f9ab1", guestIdx: 12 });
    expect(parseReplyToken("Ref: K3F9AB1-12")).toEqual({ shortCode: "3f9ab1", guestIdx: 12 });
    expect(parseReplyToken("> Ref: k3f9ab1-12\n> thanks")).toEqual({ shortCode: "3f9ab1", guestIdx: 12 });
    expect(parseReplyToken("[ref #k3f9ab1-12].")).toEqual({ shortCode: "3f9ab1", guestIdx: 12 });
  });

  it("accepts a bare token only when it is the whole text", () => {
    expect(parseReplyToken("k3f9ab1-12")).toEqual({ shortCode: "3f9ab1", guestIdx: 12 });
    expect(parseReplyToken("  <k3f9ab1-12>  ")).toEqual({ shortCode: "3f9ab1", guestIdx: 12 });
    expect(parseReplyToken("we love kitchen-12 in the morning")).toBeNull();
  });

  it("never matches random text", () => {
    for (const t of [
      "", " ", "hello world", "Re: [EV-01] Annual Client Dinner", "see you at 5-12", "k-12", "kabc-", "kabc12-x",
      "basilbrass@gmail.com", "basilbrass+news@gmail.com", "basilbrass+k@gmail.com", "basilbrass+kabc123@gmail.com",
      "basilbrass+kabc123-0@gmail.com", "ref abc-12", "the ref number is 12", "K3F9AB1 12", "+k3f9ab1-12 degrees",
    ]) expect(parseReplyToken(t), t).toBeNull();
  });

  it("rejects an index of zero and non-strings", () => {
    expect(parseReplyToken("a+kabc123-0@x.com")).toBeNull();
    expect(parseReplyToken(undefined as unknown as string)).toBeNull();
    expect(parseReplyToken(42 as unknown as string)).toBeNull();
  });

  it("a very long text is handled", () => {
    expect(parseReplyToken("x".repeat(100000) + addr)).toBeNull(); // beyond the scanned prefix: no token, no hang
    expect(parseReplyToken(addr + "x".repeat(100000))).toEqual({ shortCode: "3f9ab1", guestIdx: 12 });
  });

  it("round-trips for any short code and guest index, inside any surrounding text", () => {
    const code = fc.stringMatching(/^[a-z0-9]{6}$/);
    const local = fc.stringMatching(/^[a-z][a-z0-9.]{0,12}$/);
    const noise = fc.stringMatching(/^[ A-Za-z0-9<>",;:()\[\]!-]{0,30}$/);
    fc.assert(
      fc.property(local, code, fc.integer({ min: 1, max: 5000 }), noise, noise, (l, c, idx, pre, post) => {
        const a = makeReplyAddress(`${l}@example.com`, c, idx);
        const found = parseReplyToken(`${pre} ${a} ${post}`);
        expect(found).toEqual({ shortCode: c, guestIdx: idx });
        expect(parseReplyToken(a.toUpperCase())).toEqual({ shortCode: c, guestIdx: idx });
      }),
      { numRuns: 1000 },
    );
  });

  it("different guests of one run never collide; different runs never collide", () => {
    const seen = new Set<string>();
    for (const code of ["aaaaaa", "aaaaab", "k3f9ab"]) for (let i = 1; i <= 50; i++) seen.add(makeReplyAddress("x@y.com", code, i));
    expect(seen.size).toBe(150);
    for (const a of seen) expect(parseReplyToken(a)).not.toBeNull();
  });
});
