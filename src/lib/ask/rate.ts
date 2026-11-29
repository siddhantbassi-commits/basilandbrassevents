/**
 * A small fixed-window rate limiter for Ask: 20 questions per hour per client key.
 * In memory (per server instance): good enough to stop a loop from running up the model bill, and it never stores
 * anything but a hashed key and a counter. Pure apart from the Map it is given, so it is easy to test.
 */
export const ASK_LIMIT = 20;
export const ASK_WINDOW_MS = 60 * 60 * 1000;

export interface Bucket { start: number; count: number }

export function hit(buckets: Map<string, Bucket>, key: string, now: number, limit = ASK_LIMIT, windowMs = ASK_WINDOW_MS): { allowed: boolean; remaining: number; retryAfterSec: number } {
  // forget buckets that are over, so the map cannot grow without bound
  if (buckets.size > 5000) for (const [k, b] of buckets) if (now - b.start >= windowMs) buckets.delete(k);
  let b = buckets.get(key);
  if (!b || now - b.start >= windowMs) {
    b = { start: now, count: 0 };
    buckets.set(key, b);
  }
  if (b.count >= limit) return { allowed: false, remaining: 0, retryAfterSec: Math.ceil((b.start + windowMs - now) / 1000) };
  b.count += 1;
  return { allowed: true, remaining: limit - b.count, retryAfterSec: 0 };
}

const shared = new Map<string, Bucket>();
export const askRateLimit = (key: string, now = Date.now()) => hit(shared, key, now);
