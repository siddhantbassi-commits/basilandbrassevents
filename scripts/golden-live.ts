/**
 * Runs the whole golden set (tests/golden/replies.json) through the real readReply against the real Gemini.
 *
 *   npx tsx --env-file=.env.local scripts/golden-live.ts [--only=g001,g002] [--limit=40] [--no-write]
 *
 * Concurrency 3, polite retries when the API is rate limited. Prints accuracy per intent, exact-seat accuracy, dietary
 * accuracy, the false-yes count (a reading of COMING for a reply labelled otherwise) and tokens used. Writes
 * tests/golden/live-results.json. Never prints the key, the prompt or the provider's error text.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { readReply } from "../src/lib/ai/port";
import { stripQuotedText } from "../src/lib/ai/strip";
import { PROMPT_VERSION } from "../src/lib/ai/prompt";
import type { Intent, Reading } from "../src/lib/types";
import { loadGolden, scoreReading, type GoldenItem, type Score } from "../tests/golden/score";

const CONCURRENCY = 3;
const RETRY_WAITS_MS = [4_000, 10_000, 20_000];

interface CallLog {
  model: string;
  ok: boolean;
  promptTokens: number;
  outputTokens: number;
  latencyMs: number;
  error?: string;
}

interface ItemResult {
  id: string;
  category: string;
  tier: string;
  text: string;
  expected: { intent: Intent; extraSeats: number | null; ambiguous: boolean; dietary: { label: string; count: number }[] };
  got: Pick<Reading, "intent" | "extraSeats" | "extraSeatsAmbiguous" | "dietary" | "confidence" | "source" | "rationale" | "model">;
  score: Score;
  calls: CallLog[];
  attempts: number;
  modelAnswered: boolean;
}

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const only = flag("only")?.split(",").filter(Boolean);
const limit = Number.parseInt(flag("limit") ?? "", 10);
const noWrite = args.includes("--no-write");

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const pct = (n: number, d: number): string => (d === 0 ? "n/a" : `${((100 * n) / d).toFixed(1)}% (${n}/${d})`);

async function readOne(item: GoldenItem): Promise<ItemResult> {
  const text = stripQuotedText(item.text);
  const calls: CallLog[] = [];
  let reading: Reading | null = null;
  let attempts = 0;
  for (let i = 0; i <= RETRY_WAITS_MS.length; i++) {
    attempts++;
    const before = calls.length;
    reading = await readReply(
      { guestName: "Guest", isVip: false, replyText: text, afterClarification: item.afterClarification === true, guestId: item.id },
      { onCall: (c) => calls.push(c) },
    );
    const answered = calls.slice(before).some((c) => c.ok);
    const settledByRules = reading.source === "rules" && (reading.intent === "OPT_OUT" || reading.intent === "AUTO_REPLY" || text.trim() === "" || !/[\p{L}\p{N}]/u.test(text));
    if (answered || settledByRules || i === RETRY_WAITS_MS.length) break;
    await sleep(RETRY_WAITS_MS[i] ?? 10_000); // rate limited or overloaded: wait and ask again
  }
  const r = reading as Reading;
  return {
    id: item.id,
    category: item.category,
    tier: item.tier,
    text: item.text,
    expected: { intent: item.intent, extraSeats: item.extraSeats ?? null, ambiguous: item.ambiguous === true, dietary: item.dietary ?? [] },
    got: { intent: r.intent, extraSeats: r.extraSeats, extraSeatsAmbiguous: r.extraSeatsAmbiguous, dietary: r.dietary, confidence: r.confidence, source: r.source, rationale: r.rationale, ...(r.model ? { model: r.model } : {}) },
    score: scoreReading(item, r),
    calls,
    attempts,
    modelAnswered: calls.some((c) => c.ok),
  };
}

async function main(): Promise<void> {
  if (!(process.env.GEMINI_API_KEY ?? "").trim()) {
    console.error("GEMINI_API_KEY is not set. Run: npx tsx --env-file=.env.local scripts/golden-live.ts");
    process.exit(1);
  }
  let items = loadGolden();
  if (only && only.length > 0) items = items.filter((i) => only.includes(i.id));
  if (Number.isFinite(limit) && limit > 0) items = items.slice(0, limit);
  console.log(`Golden set: ${items.length} replies, prompt ${PROMPT_VERSION}, concurrency ${CONCURRENCY}. Key present: yes.`);

  const results: ItemResult[] = new Array<ItemResult>(items.length);
  let next = 0;
  let done = 0;
  const started = Date.now();
  async function worker(): Promise<void> {
    for (;;) {
      const idx = next++;
      const item = items[idx];
      if (!item) return;
      results[idx] = await readOne(item);
      done++;
      if (done % 10 === 0) console.log(`  ${done}/${items.length} done (${Math.round((Date.now() - started) / 1000)}s)`);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  // ---- numbers
  const intents: Intent[] = ["COMING", "DECLINING", "UNCLEAR", "OPT_OUT", "AUTO_REPLY"];
  const perIntent = intents.map((it) => {
    const rows = results.filter((r) => r.expected.intent === it);
    return { intent: it, total: rows.length, correct: rows.filter((r) => r.score.intentOk).length };
  });
  const coming = results.filter((r) => r.expected.intent === "COMING");
  const seatsOk = coming.filter((r) => r.score.seatsOk).length;
  const dietOk = coming.filter((r) => r.score.dietaryOk).length;
  const falseYes = results.filter((r) => r.score.falseYes);
  const falseNo = results.filter((r) => r.expected.intent === "COMING" && (r.got.intent === "DECLINING" || r.got.intent === "OPT_OUT"));
  const intentOk = results.filter((r) => r.score.intentOk).length;
  const exact = results.filter((r) => r.score.exact).length;
  const promptTokens = results.reduce((s, r) => s + r.calls.reduce((a, c) => a + c.promptTokens, 0), 0);
  const outputTokens = results.reduce((s, r) => s + r.calls.reduce((a, c) => a + c.outputTokens, 0), 0);
  const modelCalls = results.reduce((s, r) => s + r.calls.length, 0);
  const answered = results.filter((r) => r.modelAnswered).length;
  const latencies = results.flatMap((r) => r.calls.filter((c) => c.ok).map((c) => c.latencyMs));
  const tally = (xs: (string | undefined)[]): Record<string, number> => xs.reduce<Record<string, number>>((m, x) => ({ ...m, [x ?? "none"]: (m[x ?? "none"] ?? 0) + 1 }), {});
  const errors = tally(results.flatMap((r) => r.calls.filter((c) => !c.ok).map((c) => c.error)));

  console.log("\n=== Results ===");
  console.log(`Intent accuracy:          ${pct(intentOk, results.length)}`);
  for (const p of perIntent) console.log(`  ${p.intent.padEnd(10)} recall    ${pct(p.correct, p.total)}`);
  console.log(`Exact-seat accuracy (COMING replies): ${pct(seatsOk, coming.length)}`);
  console.log(`Dietary accuracy (COMING replies):    ${pct(dietOk, coming.length)}`);
  console.log(`Fully exact (intent+seats+dietary):   ${pct(exact, results.length)}`);
  console.log(`FALSE YES (read COMING, labelled otherwise): ${falseYes.length}`);
  console.log(`False no (COMING read as decline/opt-out):   ${falseNo.length}`);
  console.log(`Model answered ${answered}/${results.length} replies; ${modelCalls} calls; sources ${JSON.stringify(tally(results.map((r) => r.got.source)))}; models ${JSON.stringify(tally(results.map((r) => r.got.model)))}`);
  console.log(`Call failures by kind: ${JSON.stringify(errors)}`);
  console.log(`Tokens: prompt ${promptTokens}, output (thinking included) ${outputTokens}, total ${promptTokens + outputTokens}; per reply averaged over model-answered replies: ${answered ? Math.round((promptTokens + outputTokens) / answered) : 0}`);
  if (latencies.length) console.log(`Latency of good calls: median ${[...latencies].sort((a, b) => a - b)[Math.floor(latencies.length / 2)]} ms`);

  const failures = results.filter((r) => !r.score.exact);
  if (failures.length > 0) console.log(`\n--- ${failures.length} not exact ---`);
  for (const r of failures) {
    const exp = `${r.expected.intent}${r.expected.intent === "COMING" ? ` +${r.expected.ambiguous ? "?" : r.expected.extraSeats ?? 0} ${JSON.stringify(r.expected.dietary)}` : ""}`;
    const got = `${r.got.intent}${r.got.intent === "COMING" ? ` +${r.got.extraSeatsAmbiguous ? "?" : r.got.extraSeats} ${JSON.stringify(r.got.dietary)}` : ""} [${r.got.source}, ${r.got.confidence.toFixed(2)}]`;
    console.log(`${r.score.falseYes ? "FALSE-YES " : ""}${r.id} (${r.category}) ${JSON.stringify(r.text.slice(0, 90))}\n    want ${exp}\n    got  ${got} ${r.got.rationale.slice(0, 110)}`);
  }

  if (!noWrite && !(only && only.length > 0) && !(Number.isFinite(limit) && limit > 0)) {
    const out = {
      promptVersion: PROMPT_VERSION,
      ranAt: new Date().toISOString(),
      replies: results.length,
      intentAccuracy: intentOk / results.length,
      perIntentRecall: Object.fromEntries(perIntent.map((p) => [p.intent, p.total ? p.correct / p.total : null])),
      exactSeatAccuracy: coming.length ? seatsOk / coming.length : null,
      dietaryAccuracy: coming.length ? dietOk / coming.length : null,
      fullyExact: exact / results.length,
      falseYes: falseYes.length,
      falseNo: falseNo.length,
      modelAnswered: answered,
      sources: tally(results.map((r) => r.got.source)),
      models: tally(results.map((r) => r.got.model)),
      callFailures: errors,
      tokens: { prompt: promptTokens, output: outputTokens, total: promptTokens + outputTokens, averagePerAnsweredReply: answered ? Math.round((promptTokens + outputTokens) / answered) : 0 },
      results: results.map(({ calls, ...rest }) => ({ ...rest, calls: calls.length, callErrors: calls.filter((c) => !c.ok).map((c) => c.error) })),
    };
    const file = path.join(__dirname, "..", "tests", "golden", "live-results.json");
    writeFileSync(file, JSON.stringify(out, null, 1));
    console.log(`\nWrote ${path.relative(process.cwd(), file)}`);
  }
  // Exit code 2 when a false YES slipped through, so a script can gate on it.
  if (falseYes.length > 0) process.exitCode = 2;
}

main().catch(() => {
  console.error("golden-live failed unexpectedly (details withheld).");
  process.exit(1);
});
