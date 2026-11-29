/** Shared by tests/ai/golden.test.ts (rules) and scripts/golden-live.ts (real Gemini). */
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Intent, Reading } from "../../src/lib/types";

export interface GoldenItem {
  id: string;
  category: string;
  /** "clear" items must be read correctly by the rules reader (at least 95%). "hard" items must never be read as a false YES. */
  tier: "clear" | "hard";
  text: string;
  intent: Intent;
  /** COMING only. null when the number of extras is ambiguous. */
  extraSeats?: number | null;
  ambiguous?: boolean;
  dietary?: { label: string; count: number }[];
  afterClarification?: boolean;
  /** Written after the prompt was fixed and not copied from its examples. */
  heldOut?: boolean;
}

export function loadGolden(): GoldenItem[] {
  const file = path.join(__dirname, "replies.json");
  return JSON.parse(readFileSync(file, "utf8")) as GoldenItem[];
}

export interface Score {
  intentOk: boolean;
  /** Only meaningful when the expected intent is COMING. */
  seatsOk: boolean;
  dietaryOk: boolean;
  exact: boolean;
  /** The reading says COMING but the label says otherwise: the worst error. */
  falseYes: boolean;
}

const dietKey = (d: { label: string; count: number }[]): string =>
  d
    .map((x) => `${x.label}:${x.count}`)
    .sort()
    .join("|");

export function scoreReading(item: GoldenItem, r: Reading): Score {
  const intentOk = r.intent === item.intent;
  const falseYes = r.intent === "COMING" && item.intent !== "COMING";
  if (item.intent !== "COMING") return { intentOk, seatsOk: true, dietaryOk: true, exact: intentOk, falseYes };
  const wantAmbiguous = item.ambiguous === true;
  const seatsOk = intentOk && (wantAmbiguous ? r.extraSeatsAmbiguous && r.extraSeats === null : !r.extraSeatsAmbiguous && r.extraSeats === (item.extraSeats ?? 0));
  const dietaryOk = intentOk && dietKey(item.dietary ?? []) === dietKey(r.dietary);
  return { intentOk, seatsOk, dietaryOk, exact: intentOk && seatsOk && dietaryOk, falseYes };
}
