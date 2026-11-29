/**
 * AI CONTRACT (owner: Agent C). Gemini reads, rules cross-check, code decides.
 * `readReply` NEVER throws and NEVER returns junk: on any model failure it falls back to the rules reader, and a
 * disagreement between model and rules, low confidence, or malformed output yields intent UNCLEAR.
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
}

export async function readReply(_input: ReadInput, _deps?: ReplyReaderDeps): Promise<Reading> {
  throw new Error("ai: readReply is not implemented yet");
}

/** Pure, deterministic reader (no network). Conservative: anything doubtful is UNCLEAR. */
export function readWithRules(_input: ReadInput): Reading {
  throw new Error("ai: readWithRules is not implemented yet");
}

/** Removes quoted history ("On ... wrote:", "> ..." lines, signatures, "Sent from my iPhone") and trims. */
export function stripQuotedText(_raw: string): string {
  throw new Error("ai: stripQuotedText is not implemented yet");
}

/** Out-of-office, delivery failure, mailing-list noise. Looks at headers and text. */
export function detectAutoReply(_input: { subject?: string; body?: string; headers?: Record<string, string> }): "AUTO_REPLY" | "BOUNCE" | null {
  throw new Error("ai: detectAutoReply is not implemented yet");
}
