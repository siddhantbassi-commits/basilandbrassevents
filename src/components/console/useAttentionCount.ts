"use client";
import { useEffect, useState } from "react";
import { fetchAttention } from "@/lib/client/api";

/**
 * How many things need the host: polls /api/attention every 30 seconds (only while the tab is visible) and returns
 * { urgent, total }, or null until the first answer (and after a failed one, so a badge simply stays hidden).
 * It reads only; it never ticks a run (tick is skipped so a badge poll cannot cause work).
 */
export function useAttentionCount(): { urgent: number; total: number } | null {
  const [count, setCount] = useState<{ urgent: number; total: number } | null>(null);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      const r = await fetchAttention(false);
      if (!alive) return;
      setCount(r.ok ? { urgent: r.counts.urgent, total: r.counts.urgent + r.counts.soon + r.counts.headsUp } : null);
    };
    void load();
    const t = setInterval(() => void load(), 30_000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  return count;
}
