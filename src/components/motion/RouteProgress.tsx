"use client";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";

/** Dispatch this before a programmatic router.push so the brass bar knows a navigation began. */
export const NAV_START_EVENT = "cc-nav-start";
export function announceNavigation(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(NAV_START_EVENT));
}

/**
 * A slim brass line at the very top of the window while a route change is in flight. It starts on a click of an internal
 * link (or announceNavigation()) and finishes when the pathname changes. Decorative (aria-hidden), never blocks input,
 * and gives up by itself after ten seconds.
 */
export default function RouteProgress() {
  const pathname = usePathname();
  const bar = useRef<HTMLDivElement>(null);
  const running = useRef(false);
  const guard = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hide = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const finish = useCallback(() => {
    const el = bar.current;
    if (!el || !running.current) return;
    running.current = false;
    clearTimeout(guard.current);
    el.dataset.state = "done";
    clearTimeout(hide.current);
    hide.current = setTimeout(() => { if (!running.current && bar.current) bar.current.dataset.state = "idle"; }, 520);
  }, []);

  const start = useCallback(() => {
    const el = bar.current;
    if (!el || running.current) return;
    running.current = true;
    clearTimeout(hide.current);
    el.dataset.state = "idle";
    void el.offsetWidth; // restart the transition from zero
    el.dataset.state = "run";
    clearTimeout(guard.current);
    guard.current = setTimeout(finish, 10000);
  }, [finish]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented && e.button !== 0) return;
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      let u: URL;
      try { u = new URL(a.href, location.href); } catch { return; }
      if (u.origin !== location.origin || u.pathname === location.pathname) return;
      start();
    };
    document.addEventListener("click", onClick, true);
    window.addEventListener(NAV_START_EVENT, start);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener(NAV_START_EVENT, start);
    };
  }, [start]);

  useEffect(() => { finish(); }, [pathname, finish]);

  return <div ref={bar} className="cc-progress" data-state="idle" aria-hidden="true" />;
}
