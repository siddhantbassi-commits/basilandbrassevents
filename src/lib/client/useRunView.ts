"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RunView } from "@/lib/types";
import { fetchRun } from "./api";

/**
 * Live view of one run. Polls every `intervalMs` while the tab is visible and the run is open (every 20 s once closed),
 * and processes anything due (lazy tick) on the server as a side effect. `refresh()` fetches now.
 */
export function useRunView(runId: string, initial?: RunView | null, intervalMs = 3000) {
  const [view, setView] = useState<RunView | null>(initial ?? null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!initial);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    const r = await fetchRun(runId);
    if (!alive.current) return;
    if (r.ok) {
      const { ok: _ok, ...rest } = r as unknown as { ok: true } & RunView;
      setView(rest as RunView);
      setError(null);
    } else setError(r.message);
    setLoading(false);
  }, [runId]);

  useEffect(() => {
    alive.current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") await refresh();
      if (!alive.current) return;
      const closed = view?.run.phase === "CLOSED" || view?.run.phase === "CANCELLED";
      timer = setTimeout(loop, closed ? 20000 : intervalMs);
    };
    timer = setTimeout(loop, initial ? intervalMs : 0);
    const onVis = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { alive.current = false; if (timer) clearTimeout(timer); document.removeEventListener("visibilitychange", onVis); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId, intervalMs, refresh, view?.run.phase]);

  return { view, error, loading, refresh };
}
