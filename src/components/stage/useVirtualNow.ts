"use client";
import { useEffect, useRef, useState } from "react";
import type { RunView } from "@/lib/types";
import { virtualNow } from "./time";

/**
 * The run's own clock. view.now is the server's (virtual) time at the moment of the fetch; between fetches it advances
 * by real elapsed time times run.clockSpeed (1 normally, more under the demo clock). Ticks once a second while open.
 * The first render uses view.now, so the server HTML and the first client render agree.
 */
export function useVirtualNow(view: RunView): number {
  const anchor = useRef({ now: view.now, real: Date.now() });
  const [now, setNow] = useState(view.now);
  const speed = view.run.clockSpeed;
  const live = view.run.phase === "OPEN" || view.run.phase === "CLOSING";

  useEffect(() => {
    anchor.current = { now: view.now, real: Date.now() };
    setNow(view.now);
  }, [view]);

  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => setNow(virtualNow(anchor.current.now, anchor.current.real, Date.now(), speed)), 1000);
    return () => clearInterval(id);
  }, [live, speed]);

  return now;
}
