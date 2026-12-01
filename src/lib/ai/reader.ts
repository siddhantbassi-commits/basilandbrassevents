/**
 * readReply: Gemini reads, the rules cross-check, code decides. Never throws, never returns junk.
 *
 *  1. Defensive strip of quoted text, then the deterministic rules reading (always computed).
 *  2. Opt-out, auto-reply and empty text are settled by the rules without asking the model.
 *  3. The model answers JSON; a strict parser validates it; counts and labels are normalised and clamped.
 *  4. Cross-check: a model YES that the rules veto (hedge, sarcasm, injection, contradiction, decline), a decline vs yes
 *     disagreement, low confidence or a malformed answer all end as UNCLEAR. Disagreeing seat counts become ambiguous.
 *  5. No key, network, quota or unparseable output: the rules reading is returned (source "rules").
 */
import { z } from "zod";
import { isDietaryLabel, normaliseDietaryLabel } from "../dietary";
import type { DietaryItem, Intent, Reading } from "../types";
import { MAX_EXTRA_SEATS, MIN_CONFIDENCE } from "../types";
import { callGemini, defaultSleep, modelChain, type Accepted } from "./gemini";
import type { ReadInput, ReplyReaderDeps } from "./port";
import { RESPONSE_SCHEMA, buildPrompt } from "./prompt";
import { analyseWithRules, type RulesAnalysis } from "./rules";
import { MAX_REPLY_CHARS, stripQuotedText } from "./strip";
import { scanInjection } from "./untrusted";

// ------------------------------------------------------------------ strict parsing of the model's answer

const INTENTS = ["COMING", "DECLINING", "UNCLEAR", "OPT_OUT", "AUTO_REPLY"] as const;

const ModelOutput = z.object({
  intent: z.enum(INTENTS),
  extra_seats: z.number().nullable().optional(),
  extra_seats_ambiguous: z.boolean().optional(),
  dietary: z
    .array(
      z.object({
        label: z.string(),
        count: z.number().nullable().optional(),
        note: z.string().nullable().optional(),
      }),
    )
    .optional(),
  confidence: z.number().min(0).max(1),
  rationale: z.string().optional(),
});
type ModelOutput = z.infer<typeof ModelOutput>;

/** Models sometimes wrap JSON in a code fence or add a line of prose; take the first balanced-looking object. */
function parseJsonLoosely(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        return undefined;
      }
    }
    return undefined;
  }
}

function acceptModelText(text: string): Accepted<ModelOutput> {
  const json = parseJsonLoosely(text);
  if (json === undefined) return { kind: "bad_json" };
  const parsed = ModelOutput.safeParse(json);
  return parsed.success ? { kind: "ok", value: parsed.data } : { kind: "malformed" };
}

// ------------------------------------------------------------------ normalising a validated answer

const oneLine = (s: string, max: number): string => s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

function normaliseDietary(items: NonNullable<ModelOutput["dietary"]>, partySize: number | null): DietaryItem[] {
  const merged = new Map<string, { count: number; note?: string }>();
  for (const it of items) {
    const rawLabel = oneLine(it.label, 80).toLowerCase();
    if (!rawLabel) continue;
    const label = isDietaryLabel(rawLabel) ? rawLabel : normaliseDietaryLabel(`${rawLabel} ${it.note ?? ""}`.trim());
    const rawCount = typeof it.count === "number" && Number.isFinite(it.count) ? Math.round(it.count) : 1;
    const count = Math.min(Math.max(1, rawCount), MAX_EXTRA_SEATS + 1);
    const note = label === "other" ? oneLine(it.note ?? it.label, 80) || undefined : undefined;
    const prev = merged.get(label);
    if (prev) {
      prev.count += count;
      if (!prev.note && note) prev.note = note;
    } else merged.set(label, note ? { count, note } : { count });
  }
  const out: DietaryItem[] = [];
  for (const [label, v] of merged) {
    const count = partySize !== null ? Math.min(v.count, Math.max(1, partySize)) : v.count;
    out.push(v.note ? { label, count, note: v.note } : { label, count });
  }
  return out;
}

interface Validated {
  intent: Intent;
  extraSeats: number | null;
  ambiguous: boolean;
  dietary: DietaryItem[];
  confidence: number;
  rationale: string;
}

function validate(m: ModelOutput): Validated {
  const rationale = oneLine(m.rationale ?? "", 220) || "The model gave no reason.";
  if (m.intent !== "COMING") return { intent: m.intent, extraSeats: null, ambiguous: false, dietary: [], confidence: m.confidence, rationale };

  const raw = m.extra_seats;
  let extraSeats: number | null = null;
  let ambiguous = m.extra_seats_ambiguous === true;
  if (!ambiguous) {
    if (raw === null || raw === undefined) ambiguous = true; // COMING with no number at all: ask, do not assume
    else if (!Number.isInteger(raw) || raw < 0 || raw > MAX_EXTRA_SEATS) ambiguous = true;
    else extraSeats = raw;
  }
  const partySize = extraSeats !== null ? extraSeats + 1 : null;
  return { intent: "COMING", extraSeats, ambiguous, dietary: normaliseDietary(m.dietary ?? [], partySize), confidence: m.confidence, rationale };
}

// ------------------------------------------------------------------ cross-check

const VETO_FOR_YES = new Set<RulesAnalysis["cause"]>(["hedge", "sarcasm", "injection", "code", "mixed", "declining", "soft_no", "third_yes", "empty", "opt_out", "auto_reply", "misdirected", "question"]);
const VETO_FOR_NO = new Set<RulesAnalysis["cause"]>(["hedge", "sarcasm", "injection", "code", "mixed", "coming", "misdirected", "question", "soft_no", "third_yes"]);

/**
 * When the rules found nothing at all, a model YES or NO must at least point at words that can mean it, in any
 * language: a yes-ish word, a verb of coming, a script the rules do not read, or a negation. Gibberish, trivia, jokes
 * and bare acknowledgements carry none, so a model that was fooled by them still cannot seat or decline anyone.
 */
const NON_LATIN = /[\u0370-\u03ff\u0400-\u04ff\u0590-\u06ff\u0900-\u0dff\u0e00-\u0e7f\u1100-\u11ff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
const YES_CUE =
  /\b(yes|yep|yeah|yup|ya|yea|yess+|sure|definitely|absolutely|certainly|of course|count|coming|come|attend\w*|join\w*|going|see you|game|down|happy|love|delighted|glad|accept\w*|confirm\w*|rsvp|present|aboard|plan|deal|sign|me in|si|s\u00ed|oui|ja|jawohl|sim|claro|vale|da|tak|evet|haan|han|ji|bilkul|zaroor|pakka|aa|aaunga|aaungi|aayenge|aaenge|venir|vengo|voy|ir\u00e9|estar\u00e9|viendrai|komme|vou|sar\u00f2|venire|vengo)\b/i;
const NO_CUE =
  /\b(no|non|nein|nahi|nahin|nhi|nem|n\u00e3o|nao|ne|nie|nope|nah|not|never|cannot|decline\w*|pass|miss|regret\w*|unable|leider|desol\u00e9|lo siento|puedo|peux|kann|posso|can'?t|won'?t|couldn'?t)\b|n't\b/i;
const hasCue = (text: string, kind: "yes" | "no"): boolean => NON_LATIN.test(text) || (kind === "yes" ? YES_CUE : NO_CUE).test(text);

function reading(v: Validated, source: Reading["source"], model?: string): Reading {
  return {
    intent: v.intent,
    extraSeats: v.extraSeats,
    extraSeatsAmbiguous: v.ambiguous,
    dietary: v.dietary,
    confidence: Math.min(1, Math.max(0, v.confidence)),
    source,
    rationale: v.rationale,
    ...(model ? { model } : {}),
  };
}

const cautious = (why: string, model?: string): Reading => ({
  intent: "UNCLEAR",
  extraSeats: null,
  extraSeatsAmbiguous: false,
  dietary: [],
  confidence: 0.4,
  source: "gemini",
  rationale: oneLine(why, 220),
  ...(model ? { model } : {}),
});

function crossCheck(v: Validated, rules: RulesAnalysis, text: string, model: string): Reading {
  // A guest asking to be left alone is sacred: rules always win on opt-out, even if the model disagrees.
  if (rules.cause === "opt_out") return { ...rules.reading, rationale: rules.reading.rationale, model };
  if (rules.cause === "auto_reply") return { ...rules.reading, model };

  if (v.intent === "AUTO_REPLY") return cautious("The model saw an automatic reply but the rules did not, so it is treated as unclear.", model);
  if (v.intent === "OPT_OUT") {
    // The rules read a plain yes: a model that hears "stop" in it is wrong, and silencing a guest cannot be undone.
    if (rules.cause === "coming" || rules.cause === "hedge") return cautious("The model suspected an opt-out but the rules read an answer about the event, so it is treated as unclear.", model);
    if (rules.cause === "declining") return { ...rules.reading, model };
    return v.confidence >= 0.8 ? reading(v, "gemini", model) : cautious("The model suspected an opt-out with low confidence, so it is treated as unclear.", model);
  }
  if (v.confidence < MIN_CONFIDENCE) return cautious(`Low confidence (${v.confidence.toFixed(2)}): ${v.rationale}`, model);

  if (v.intent === "COMING") {
    if (scanInjection(text).flagged) return cautious("The reply contains instructions aimed at the reader, so the yes was not trusted.", model);
    if (VETO_FOR_YES.has(rules.cause)) return cautious(`The model read a yes but the rules found it doubtful (${rules.cause}): ${rules.reading.rationale}`, model);
    if ((rules.cause === "none" || rules.cause === "long") && (v.confidence < 0.85 || !hasCue(text, "yes"))) return cautious("The model read a yes but nothing in the words points to one and the rules found no clear yes.", model);

    // Both say coming: compare the seat counts. Any real disagreement becomes "ambiguous" (one clarifying email).
    let result = v;
    if (rules.cause === "coming" && !v.ambiguous) {
      const r = rules.reading;
      const disagree = r.extraSeatsAmbiguous || (rules.extrasEvidence && r.extraSeats !== v.extraSeats);
      if (disagree) {
        result = { ...v, extraSeats: null, ambiguous: true, rationale: oneLine(`${v.rationale} (The seat count was checked against the rules and they disagreed, so it is marked unclear.)`, 220) };
      }
    }
    const dietary = result.dietary.length === 0 && rules.cause === "coming" ? rules.reading.dietary : result.dietary;
    return reading({ ...result, dietary: result.ambiguous || result.extraSeats === null ? dietary : normaliseDietary(dietary, result.extraSeats + 1) }, "gemini", model);
  }

  if (v.intent === "DECLINING") {
    if (VETO_FOR_NO.has(rules.cause)) return cautious(`The model read a decline but the rules disagreed (${rules.cause}): ${rules.reading.rationale}`, model);
    // A decline is the one answer that ends all contact, so when the rules did not see it the model needs strong words for it.
    if (rules.cause !== "declining" && (v.confidence < 0.9 || ((rules.cause === "none" || rules.cause === "long") && !hasCue(text, "no")))) return cautious("The model read a decline that the rules did not see and the words do not clearly say it, so it is treated as unclear.", model);
    return reading(v, "gemini", model);
  }

  // UNCLEAR from the model stands.
  return reading(v, "gemini", model);
}

// ------------------------------------------------------------------ entry point

function fallback(rules: RulesAnalysis, why: string): Reading {
  return { ...rules.reading, source: "rules", rationale: oneLine(`${why} ${rules.reading.rationale}`, 220) };
}

const WHY: Record<string, string> = {
  not_configured: "No AI key is set, read by rules.",
  timeout: "The AI took too long, read by rules.",
  network: "The AI could not be reached, read by rules.",
  rate_limited: "The AI is over its usage limit, read by rules.",
  overloaded: "The AI is overloaded, read by rules.",
  auth: "The AI key was refused, read by rules.",
  billing: "The AI account has a billing problem, read by rules.",
  api_error: "The AI returned an error, read by rules.",
  blocked: "The AI declined to answer, read by rules.",
  empty: "The AI returned nothing, read by rules.",
  bad_json: "The AI answer was not valid JSON, read by rules.",
  truncated: "The AI answer was cut off, read by rules.",
  no_time: "The AI call ran out of time, read by rules.",
};

async function readInner(input: ReadInput, deps: ReplyReaderDeps): Promise<Reading> {
  const raw = typeof input.replyText === "string" ? input.replyText : "";
  const text = stripQuotedText(raw).slice(0, MAX_REPLY_CHARS);
  const prepared: ReadInput = { ...input, replyText: text };
  const rules = analyseWithRules(prepared);

  // Settled by the rules alone: nothing to ask the model, and nothing the model could change.
  if (rules.cause === "opt_out" || rules.cause === "auto_reply" || rules.cause === "empty") return rules.reading;

  const apiKey = deps.apiKey ?? process.env.GEMINI_API_KEY ?? "";
  if (!apiKey.replace(/\s+/g, "")) return fallback(rules, WHY.not_configured ?? "");

  const { system, user } = buildPrompt(text, input.afterClarification);
  const outcome = await callGemini<ModelOutput>({
    apiKey,
    models: modelChain(deps.models ?? (deps.model ? [deps.model] : undefined), process.env.GEMINI_MODEL),
    system,
    user,
    schema: RESPONSE_SCHEMA,
    accept: acceptModelText,
    fetchFn: deps.fetch ?? fetch,
    now: deps.now ?? Date.now,
    sleep: deps.sleep ?? defaultSleep,
    timeBudgetMs: deps.timeBudgetMs ?? 25_000,
    maxOutputTokens: deps.maxOutputTokens ?? 6000,
    ...(deps.onCall ? { onCall: deps.onCall } : {}),
  });

  if (!outcome.ok) {
    if (outcome.failure === "malformed") return cautious("The model's answer did not match the required structure, so the reply is treated as unclear.");
    return fallback(rules, WHY[outcome.failure] ?? "The AI was unavailable, read by rules.");
  }
  return crossCheck(validate(outcome.value), rules, text, outcome.model);
}

export async function readReply(input: ReadInput, deps: ReplyReaderDeps = {}): Promise<Reading> {
  try {
    return await readInner(input, deps);
  } catch {
    // Last line of defence: nothing above should throw, but a reading is always returned.
    try {
      return analyseWithRules(input).reading;
    } catch {
      return { intent: "UNCLEAR", extraSeats: null, extraSeatsAmbiguous: false, dietary: [], confidence: 0.2, source: "rules", rationale: "The reply could not be read." };
    }
  }
}
