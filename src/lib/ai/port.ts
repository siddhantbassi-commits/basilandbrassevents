/**
 * AI CONTRACT (owner: Agent C). Gemini reads, rules cross-check, code decides.
 * `readReply` NEVER throws and NEVER returns junk: on any model failure it falls back to the rules reader, and a
 * disagreement between model and rules, low confidence, or malformed output yields intent UNCLEAR.
 *
 * Layout: this file holds the contract types and re-exports the implementations.
 *   reader.ts    readReply (model call + validation + cross-check)
 *   gemini.ts    REST client, model chain, retries, time budget
 *   prompt.ts    PROMPT_VERSION, system prompt, few-shot examples, response schema
 *   rules.ts     readWithRules (deterministic lexicon reader)
 *   strip.ts     stripQuotedText
 *   autoreply.ts detectAutoReply
 *   untrusted.ts delimiters and injection scan
 */
import type { Reading } from "../types";

export interface ReadInput {
  guestName: string;
  isVip: boolean;
  /** The NEW text of the reply only (quoted history already stripped by stripQuotedText). Untrusted. */
  replyText: string;
  /** True when we already sent the one clarifying email. */
  afterClarification: boolean;
  runId?: string;
  guestId?: string;
}

export interface ReplyReaderDeps {
  /** Injected for tests; defaults to global fetch. */
  fetch?: typeof fetch;
  apiKey?: string;
  model?: string;
  now?: () => number;
  /** Called after every model call (ok or not) so the store can log tokens and latency. */
  onCall?: (c: { model: string; ok: boolean; promptTokens: number; outputTokens: number; latencyMs: number; error?: string }) => void;
  // ---- optional extras (not part of the original contract)
  /** Models to try, in order. Overrides `model` and the default chain. */
  models?: string[];
  /** Total time for all model attempts together. Default 25 000 ms. */
  timeBudgetMs?: number;
  /** Replaces the backoff sleep (tests pass an instant one). */
  sleep?: (ms: number) => Promise<void>;
  /** Output token budget per call, thinking included. Default 6000. */
  maxOutputTokens?: number;
}

export { readReply } from "./reader";
export { readWithRules } from "./rules";
export { stripQuotedText } from "./strip";
export { detectAutoReply } from "./autoreply";
export { PROMPT_VERSION } from "./prompt";
export type { Reading };
