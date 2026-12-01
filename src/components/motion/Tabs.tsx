"use client";
import { m } from "motion/react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useReducedMotionPref } from "./hooks";

export interface TabDef { id: string; label: ReactNode; panel: ReactNode; icon?: ReactNode; count?: ReactNode }

/**
 * Accessible tabs (WAI-ARIA tabs pattern): roles, roving tabindex, Arrow/Home/End keys, optional hash sync (#id).
 * A brass pill slides under the selected tab (one shared layoutId). The old panel fades out in 110ms, the new one rises in,
 * and the box between them animates its height, so the page below glides rather than jumps. Every panel stays mounted
 * (so state and server HTML survive); inactive ones are `hidden`. Reduced motion: instant swap.
 */
export default function Tabs({ tabs, label, initial, hashSync = true, onChange, className = "" }: { tabs: TabDef[]; label: string; initial?: string; hashSync?: boolean; onChange?: (id: string) => void; className?: string }) {
  const uid = useId();
  const reduced = useReducedMotionPref();
  const first = initial && tabs.some((t) => t.id === initial) ? initial : tabs[0]!.id;
  const [active, setActive] = useState(first); // the selected tab
  const [shown, setShown] = useState(first); // the panel on screen (lags `active` by the fade-out)
  const box = useRef<HTMLDivElement>(null);
  const prevH = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const btns = useRef<Map<string, HTMLButtonElement>>(new Map());
  const ids = new Set(tabs.map((t) => t.id));

  const select = useCallback((id: string, focus = false, writeHash = true) => {
    if (!ids.has(id)) return;
    setActive(id);
    onChange?.(id);
    if (focus) btns.current.get(id)?.focus();
    if (hashSync && writeHash) {
      try { history.replaceState(history.state, "", `#${id}`); } catch { /* sandboxed frame */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hashSync, onChange, tabs]);

  // initial hash, and hashchange (back/forward, an in-page link to #seats)
  useEffect(() => {
    if (!hashSync) return;
    const read = (write: boolean) => {
      const h = decodeURIComponent(location.hash.replace(/^#/, ""));
      if (h && ids.has(h)) { setActive(h); setShown(h); if (write) onChange?.(h); }
    };
    read(false);
    const on = () => read(true);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hashSync]);

  // fade out the old panel, then show the new one
  useEffect(() => {
    if (active === shown) return;
    const el = box.current;
    prevH.current = el ? el.offsetHeight : null;
    if (reduced || !el) { setShown(active); return; }
    el.dataset.leaving = "1";
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { delete el.dataset.leaving; setShown(active); }, 110);
    return () => clearTimeout(timer.current);
  }, [active, shown, reduced]);

  // glide the box to its new height after the swap
  useLayoutEffect(() => {
    const el = box.current, h0 = prevH.current;
    prevH.current = null;
    if (!el || h0 === null || reduced || typeof el.animate !== "function") return;
    const h1 = el.offsetHeight;
    if (Math.abs(h1 - h0) < 2) return;
    el.style.overflow = "hidden";
    const a = el.animate([{ height: `${h0}px` }, { height: `${h1}px` }], { duration: 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
    const done = () => { el.style.overflow = ""; };
    a.onfinish = done;
    a.oncancel = done;
  }, [shown, reduced]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = tabs.findIndex((t) => t.id === active);
    let n = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") n = (i + 1) % tabs.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") n = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") n = 0;
    else if (e.key === "End") n = tabs.length - 1;
    if (n < 0) return;
    e.preventDefault();
    select(tabs[n]!.id, true);
  };

  return (
    <div className={`cc-tabs ${className}`}>
      <div role="tablist" aria-label={label} className="cc-tabs__list" onKeyDown={onKey}>
        {tabs.map((t) => {
          const on = t.id === active;
          return (
            <button
              key={t.id}
              ref={(el) => { if (el) btns.current.set(t.id, el); else btns.current.delete(t.id); }}
              type="button"
              role="tab"
              id={`${uid}-tab-${t.id}`}
              aria-selected={on}
              aria-controls={`${uid}-panel-${t.id}`}
              tabIndex={on ? 0 : -1}
              className="cc-tabs__tab"
              onClick={() => select(t.id)}
            >
              {on ? <m.span layoutId={`${uid}-pill`} className="cc-tabs__pill" transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 520, damping: 40, mass: 0.8 }} /> : null}
              <span className="cc-tabs__label">{t.icon}{t.label}{t.count !== undefined ? <span className="cc-tabs__count">{t.count}</span> : null}</span>
            </button>
          );
        })}
      </div>
      <div ref={box} className="cc-tabs__box">
        {tabs.map((t) => (
          <div
            key={t.id}
            role="tabpanel"
            id={`${uid}-panel-${t.id}`}
            aria-labelledby={`${uid}-tab-${t.id}`}
            hidden={t.id !== shown}
            tabIndex={0}
            className="cc-tabs__panel"
          >
            {t.panel}
          </div>
        ))}
      </div>
    </div>
  );
}
