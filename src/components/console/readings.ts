"use client";
import { useCallback, useEffect, useState } from "react";

export interface ReadingRecord {
  messageId: string | null;
  guestId: string | null;
  at: number;
  source: "gemini" | "rules" | "api";
  intent: string;
  extraSeats: number | null;
  extraSeatsAmbiguous: boolean;
  confidence: number | null;
  dietary: { label: string; count: number; note?: string }[];
  model: string | null;
  afterClarification: boolean;
  rationale: string;
}
export interface DecisionRecord { guestId: string | null; at: number; action: string; reason: string; actor: string; seats: number | null }
export interface ReadingsData { readings: ReadingRecord[]; decisions: DecisionRecord[] }

/** Fetches what was understood from each reply. Returns null data (not an error) when the endpoint is unavailable. */
export async function fetchReadings(runId: string): Promise<ReadingsData | null> {
  try {
    const res = await fetch(`/api/ask/readings?run=${encodeURIComponent(runId)}`, { cache: "no-store" });
    if (!res.ok) return null;
    const j = (await res.json()) as { ok?: boolean } & Partial<ReadingsData>;
    if (j.ok === false) return null;
    return { readings: j.readings ?? [], decisions: j.decisions ?? [] };
  } catch {
    return null;
  }
}

/** undefined while the first answer is awaited, null when the endpoint is unavailable. */
export function useReadings(runId: string, refreshKey: unknown): ReadingsData | null | undefined {
  const [data, setData] = useState<ReadingsData | null | undefined>(undefined);
  const load = useCallback(async () => { setData(await fetchReadings(runId)); }, [runId]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load, refreshKey]);
  return data;
}

export const INTENT_WORDS: Record<string, string> = {
  COMING: "Coming",
  DECLINING: "Cannot come",
  UNCLEAR: "Unclear",
  OPT_OUT: "Asked not to be contacted",
  AUTO_REPLY: "Automatic reply",
};
