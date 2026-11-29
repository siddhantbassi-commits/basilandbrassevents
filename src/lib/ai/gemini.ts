/**
 * Gemini over plain REST, so there is no SDK to carry and a test can hand in a fake `fetch`.
 * Nothing here logs or returns the key, the prompt or the provider's error text: failures are reduced to a short code.
 *
 * Gemini 3.x models spend output tokens THINKING before they answer, and those count against maxOutputTokens, so the
 * budget is several thousand tokens. A cut-off answer (finishReason MAX_TOKENS) is retried with a larger budget.
 */

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models";

/** Best first. Model names drift, so this is the one place to change; GEMINI_MODEL pins a single model. */
export const DEFAULT_MODELS = ["gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-flash-latest"];

/** Hidden newlines or spaces from a pasted key would break the header, so all whitespace goes. */
export const cleanKey = (raw: string | undefined): string => (raw ?? "").replace(/\s+/g, "");

export function modelChain(explicit: string[] | undefined, single: string | undefined): string[] {
  if (explicit && explicit.length > 0) return explicit;
  const one = single?.trim();
  return one ? [one] : DEFAULT_MODELS;
}

export type GeminiFailure = "timeout" | "network" | "rate_limited" | "overloaded" | "auth" | "billing" | "api_error" | "blocked" | "empty" | "bad_json" | "truncated" | "malformed" | "not_configured" | "no_time";

/** What the caller's `accept` says about one answer. */
export type Accepted<T> = { kind: "ok"; value: T } | { kind: "bad_json" } | { kind: "malformed" };

export interface GeminiCallOptions<T> {
  apiKey: string;
  models: string[];
  system: string;
  user: string;
  schema: Record<string, unknown>;
  accept: (text: string) => Accepted<T>;
  fetchFn: typeof fetch;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  timeBudgetMs: number;
  maxOutputTokens: number;
  onCall?: (c: { model: string; ok: boolean; promptTokens: number; outputTokens: number; latencyMs: number; error?: string }) => void;
}

export type GeminiOutcome<T> = { ok: true; value: T; model: string } | { ok: false; failure: GeminiFailure };

interface GeminiBody {
  promptFeedback?: { blockReason?: string };
  candidates?: { content?: { parts?: { text?: unknown; thought?: unknown }[] }; finishReason?: string }[];
  usageMetadata?: { promptTokenCount?: unknown; candidatesTokenCount?: unknown; thoughtsTokenCount?: unknown };
}

const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);

const BLOCKED = new Set(["SAFETY", "RECITATION", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "IMAGE_SAFETY"]);

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export { defaultSleep };

function failureFromStatus(status: number, body: unknown): GeminiFailure {
  const e = (body as { error?: { status?: unknown; message?: unknown } } | null)?.error;
  const word = typeof e?.status === "string" ? e.status : "";
  const message = typeof e?.message === "string" ? e.message : "";
  if ((status === 402 || status === 403) && /billing|outstanding balance|payment/i.test(message)) return "billing";
  if (status === 429 || word === "RESOURCE_EXHAUSTED") return "rate_limited";
  if (status === 401 || status === 403 || word === "PERMISSION_DENIED" || word === "UNAUTHENTICATED") return "auth";
  if (status === 400 && /api key|api_key/i.test(message)) return "auth";
  if (status === 408 || status === 500 || status === 502 || status === 503 || status === 504 || word === "UNAVAILABLE" || word === "DEADLINE_EXCEEDED") return "overloaded";
  return "api_error";
}

/** A 404, or a 400 that says the model is not supported, means: try the next model. */
function modelMissing(status: number, body: unknown): boolean {
  if (status === 404) return true;
  const message = (body as { error?: { message?: unknown } } | null)?.error?.message;
  return status === 400 && typeof message === "string" && /model/i.test(message) && /not (found|supported)|unsupported/i.test(message);
}

function withTimeout<T>(p: Promise<T>, ms: number, controller: AbortController): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      controller.abort();
      const err = new Error("timeout");
      err.name = "TimeoutError";
      reject(err);
    }, ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error("network"));
      },
    );
  });
}

export async function callGemini<T>(opts: GeminiCallOptions<T>): Promise<GeminiOutcome<T>> {
  const key = cleanKey(opts.apiKey);
  if (!key) return { ok: false, failure: "not_configured" };
  const started = opts.now();
  const remaining = () => opts.timeBudgetMs - (opts.now() - started);
  let last: GeminiFailure = "no_time";

  for (const [mi, model] of opts.models.entries()) {
    const lastModel = mi === opts.models.length - 1;
    let maxTokens = opts.maxOutputTokens;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (remaining() < 1500) return { ok: false, failure: last === "no_time" ? "timeout" : last };
      const callStart = opts.now();
      let failure: GeminiFailure | null = null;
      let usage = { promptTokens: 0, outputTokens: 0 };
      let value: T | undefined;
      let nextModelNow = false;
      let retryable = true;
      try {
        const controller = new AbortController();
        const res = await withTimeout(
          opts.fetchFn(`${ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
            method: "POST",
            headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: opts.system }] },
              contents: [{ role: "user", parts: [{ text: opts.user }] }],
              generationConfig: { temperature: 0, maxOutputTokens: maxTokens, responseMimeType: "application/json", responseSchema: opts.schema },
            }),
            signal: controller.signal,
          }),
          Math.min(14_000, Math.max(1_000, remaining() - 200)),
          controller,
        );
        const json: unknown = await res.json().catch(() => null);
        if (!res.ok) {
          failure = failureFromStatus(res.status, json);
          if (modelMissing(res.status, json)) {
            nextModelNow = true;
            retryable = false;
          }
          if (failure === "auth" || failure === "billing") retryable = false;
          if (failure === "api_error") retryable = false; // a plain 400 will not get better by asking again
          if (failure === "rate_limited") nextModelNow = !lastModel;
        } else if (!json || typeof json !== "object") {
          failure = "empty";
        } else {
          const body = json as GeminiBody;
          const u = body.usageMetadata ?? {};
          usage = { promptTokens: count(u.promptTokenCount), outputTokens: count(u.candidatesTokenCount) + count(u.thoughtsTokenCount) };
          const cand = body.candidates?.[0];
          const reason = cand?.finishReason;
          if (body.promptFeedback?.blockReason || (reason !== undefined && BLOCKED.has(reason))) {
            failure = "blocked";
            retryable = false;
          } else {
            const text = (cand?.content?.parts ?? [])
              .filter((p) => typeof p.text === "string" && p.thought !== true)
              .map((p) => p.text as string)
              .join("")
              .trim();
            if (!text) failure = reason === "MAX_TOKENS" ? "truncated" : "empty";
            else {
              const accepted = opts.accept(text);
              if (accepted.kind === "ok") value = accepted.value;
              else failure = reason === "MAX_TOKENS" ? "truncated" : accepted.kind;
            }
            if (failure === "truncated") maxTokens = Math.min(Math.round(maxTokens * 1.6), 16_000);
          }
        }
      } catch (e) {
        failure = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError") ? "timeout" : "network";
      }

      const latencyMs = Math.max(0, opts.now() - callStart);
      try {
        opts.onCall?.({ model, ok: value !== undefined, promptTokens: usage.promptTokens, outputTokens: usage.outputTokens, latencyMs, ...(failure ? { error: failure } : {}) });
      } catch {
        /* a logging callback must never break a reading */
      }

      if (value !== undefined) return { ok: true, value, model };
      if (failure) last = failure;
      if (failure === "auth" || failure === "billing" || failure === "blocked") return { ok: false, failure };
      if (nextModelNow || !retryable) {
        if (nextModelNow && failure === "rate_limited") await opts.sleep(Math.min(250, Math.max(0, remaining() - 1500)));
        break;
      }
      // retry the same model once after a short backoff
      if (attempt === 0) {
        const wait = failure === "rate_limited" ? 1200 : 350;
        await opts.sleep(Math.min(wait, Math.max(0, remaining() - 1500)));
      }
    }
  }
  return { ok: false, failure: last };
}
