/**
 * Gathers what the "Needs you" rules read, from injected pieces (so it is testable and service.ts stays small).
 * Never throws for a bad run, never waits longer than `budgetMs` (a slow database gives a partial list, flagged), reads only.
 */
import type { RunView } from "../types";
import { countAttention, deriveAttention, type AttentionItem, type AttentionMessage } from "./rules";

export const ATTENTION_RUN_CAP = 60;
export const ATTENTION_BUDGET_MS = 8_000;

export interface AttentionResult {
  ok: true;
  items: AttentionItem[];
  counts: { urgent: number; soon: number; headsUp: number };
  generatedAt: number;
  /** True when some runs could not be read in time or failed to load. */
  partial: boolean;
}

export interface GatherDeps {
  now: () => number;
  /** The newest runs, newest first (phase included). */
  listRuns: (limit: number) => Promise<{ runId: string; phase: string }[]>;
  buildView: (runId: string) => Promise<RunView | null>;
  /** Outbound messages that are queued or failed, for these runs. */
  outboundTrouble: (runIds: string[]) => Promise<AttentionMessage[]>;
  /** Inbound mail that matched no run. */
  unmatched: () => Promise<AttentionMessage[]>;
  /** Lazy tick of every open run (as the Season list does). Failure is not fatal. */
  tick?: () => Promise<void>;
}

async function pool<T>(items: readonly T[], concurrency: number, fn: (x: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, worker));
}

export async function gatherAttention(d: GatherDeps, opts: { limit?: number; budgetMs?: number } = {}): Promise<AttentionResult> {
  const budget = opts.budgetMs ?? ATTENTION_BUDGET_MS;
  const deadline = Date.now() + budget;
  const limit = Math.max(1, Math.min(ATTENTION_RUN_CAP, Math.trunc(opts.limit ?? ATTENTION_RUN_CAP)));
  const views: RunView[] = [];
  let unmatched: AttentionMessage[] = [];
  let trouble: AttentionMessage[] = [];
  let partial = false;

  const work = async (): Promise<void> => {
    if (d.tick) {
      try {
        await d.tick();
      } catch {
        /* a failing tick never fails a read */
      }
    }
    const runs = (await d.listRuns(limit)).filter((r) => r.phase !== "CANCELLED").slice(0, limit);
    const ids = runs.map((r) => r.runId);
    const [t, u] = await Promise.all([
      d.outboundTrouble(ids).catch(() => { partial = true; return [] as AttentionMessage[]; }),
      d.unmatched().catch(() => { partial = true; return [] as AttentionMessage[]; }),
    ]);
    trouble = t;
    unmatched = u;
    await pool(ids, 5, async (runId) => {
      if (Date.now() > deadline) { partial = true; return; }
      try {
        const v = await d.buildView(runId);
        if (v) views.push(v);
      } catch {
        partial = true;
      }
    });
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<"timeout">((resolve) => { timer = setTimeout(() => resolve("timeout"), budget); });
  const job = work();
  job.catch(() => undefined);
  try {
    const r = await Promise.race([job.then(() => "done" as const), timedOut]);
    if (r === "timeout") partial = true;
  } finally {
    if (timer) clearTimeout(timer);
  }

  const byRun = new Map<string, AttentionMessage[]>();
  for (const m of trouble) if (m.runId) byRun.set(m.runId, [...(byRun.get(m.runId) ?? []), m]);
  const generatedAt = d.now();
  const items = deriveAttention(
    { runs: views.slice().map((view) => ({ view, messages: byRun.get(view.run.runId) ?? [] })), unmatched },
    generatedAt,
  );
  return { ok: true, items, counts: countAttention(items), generatedAt, partial };
}
