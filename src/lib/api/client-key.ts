import { createHash } from "node:crypto";

const SALT = "curtain-call:rate-limit:v1:";

/**
 * Rate-limit key: SHA-256 of the first x-forwarded-for entry plus a fixed salt. The raw address is never stored or logged.
 * Falls back to x-real-ip, then to a constant (so unknown callers share one bucket instead of bypassing the limit).
 */
export function clientKey(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  const first = xff?.split(",")[0]?.trim();
  const ip = first || req.headers.get("x-real-ip")?.trim() || "unknown";
  return createHash("sha256").update(SALT + ip).digest("hex");
}
