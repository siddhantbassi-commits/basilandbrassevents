import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { clientKey } from "@/lib/api/client-key";

const withIp = (xff?: string, real?: string) => {
  const headers: Record<string, string> = {};
  if (xff !== undefined) headers["x-forwarded-for"] = xff;
  if (real !== undefined) headers["x-real-ip"] = real;
  return new Request("http://localhost/x", { headers });
};

describe("clientKey", () => {
  it("is a 64-char SHA-256 hex digest that never contains the raw address", () => {
    const k = clientKey(withIp("203.0.113.7"));
    expect(k).toMatch(/^[0-9a-f]{64}$/);
    expect(k).not.toContain("203");
  });

  it("is salted: not the bare SHA-256 of the address", () => {
    const bare = createHash("sha256").update("203.0.113.7").digest("hex");
    expect(clientKey(withIp("203.0.113.7"))).not.toBe(bare);
  });

  it("uses only the first x-forwarded-for entry", () => {
    expect(clientKey(withIp("203.0.113.7, 10.0.0.1, 10.0.0.2"))).toBe(clientKey(withIp("203.0.113.7")));
    expect(clientKey(withIp("  203.0.113.7  ,10.0.0.1"))).toBe(clientKey(withIp("203.0.113.7")));
  });

  it("different clients get different keys; same client is stable", () => {
    expect(clientKey(withIp("1.1.1.1"))).not.toBe(clientKey(withIp("1.1.1.2")));
    expect(clientKey(withIp("1.1.1.1"))).toBe(clientKey(withIp("1.1.1.1")));
  });

  it("falls back to x-real-ip, then to one shared bucket", () => {
    expect(clientKey(withIp(undefined, "9.9.9.9"))).toBe(clientKey(withIp("9.9.9.9")));
    expect(clientKey(withIp())).toMatch(/^[0-9a-f]{64}$/);
    expect(clientKey(withIp())).toBe(clientKey(withIp("")));
  });
});
