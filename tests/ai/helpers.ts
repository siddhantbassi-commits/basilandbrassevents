import type { ReadInput } from "../../src/lib/ai/port";

export const KEY = "AIzaSyFAKE-test-key-0123456789abcdef";

export const input = (replyText: string, extra: Partial<ReadInput> = {}): ReadInput => ({
  guestName: "Test Guest",
  isVip: false,
  replyText,
  afterClarification: false,
  ...extra,
});

export interface FakeBody {
  text?: string;
  parts?: Record<string, unknown>[];
  finishReason?: string;
  usage?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
}

export function geminiBody(b: FakeBody): Record<string, unknown> {
  return {
    candidates: [{ content: { role: "model", parts: b.parts ?? [{ text: b.text ?? "" }] }, finishReason: b.finishReason ?? "STOP" }],
    usageMetadata: b.usage ?? { promptTokenCount: 1000, candidatesTokenCount: 50, thoughtsTokenCount: 200 },
  };
}

export const answer = (o: Record<string, unknown>, usage?: FakeBody["usage"]): FakeBody => ({ text: JSON.stringify(o), ...(usage ? { usage } : {}) });

export const coming = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  intent: "COMING",
  extra_seats: 0,
  extra_seats_ambiguous: false,
  dietary: [],
  confidence: 0.95,
  rationale: "Clear yes.",
  ...over,
});

export type Step = { status?: number; body?: unknown; fake?: FakeBody; throws?: Error; hang?: boolean };

export interface RecordedCall {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

/** A scripted fetch. Steps are consumed in order; the last step repeats. */
export function scriptedFetch(steps: Step[]): { fetch: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  let i = 0;
  const fn = (async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const step = steps[Math.min(i, steps.length - 1)] as Step;
    i++;
    calls.push({
      url: String(url),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
    });
    if (step.throws) throw step.throws;
    if (step.hang) return new Promise<Response>(() => undefined);
    const payload = step.body ?? (step.fake ? geminiBody(step.fake) : {});
    return new Response(JSON.stringify(payload), { status: step.status ?? 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { fetch: fn, calls };
}

export const noSleep = async (): Promise<void> => undefined;

export function clock(step = 25): () => number {
  let t = 1_700_000_000_000;
  return () => (t += step);
}
