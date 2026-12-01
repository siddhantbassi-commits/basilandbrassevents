"use client";
import { useEffect, useRef } from "react";
import { countAt, easeOut, formatCount, progressAt, type CountFormat } from "./ease";
import { useReducedMotionPref } from "./hooks";

/**
 * A number that counts up when it scrolls into view, and counts from the old value to the new one if it changes later.
 * The final value is real text from the first byte (visually hidden, read by screen readers and scripts); the animated
 * digits are drawn by CSS from a data attribute, so there is exactly one text node holding the number. A hidden twin of the
 * final value reserves the width, so nothing shifts while counting. Tabular figures. Reduced motion: the final value only.
 */
export default function CountUp({ value, from = 0, duration = 1100, className, ...fmt }: { value: number; from?: number; duration?: number; className?: string } & CountFormat) {
  const root = useRef<HTMLSpanElement>(null);
  const vis = useRef<HTMLSpanElement>(null);
  const shownValue = useRef<number | null>(null); // what the digits last settled on (null until first seen)
  const reduced = useReducedMotionPref();
  const final = formatCount(value, fmt);
  const { decimals = 0, prefix, suffix, locale } = fmt;

  useEffect(() => {
    const el = root.current, v = vis.current;
    if (!el || !v) return;
    const f: CountFormat = { decimals, prefix, suffix, locale };
    let raf = 0;
    const settle = () => { v.dataset.now = formatCount(value, f); shownValue.current = value; delete el.dataset.counting; };
    if (reduced || typeof IntersectionObserver === "undefined") { settle(); return; }
    const run = (start: number) => {
      el.dataset.counting = "run";
      const t0 = performance.now();
      const tick = (now: number) => {
        const p = progressAt(now - t0, duration);
        v.dataset.now = formatCount(countAt(start, value, p, easeOut, decimals), f);
        if (p < 1) raf = requestAnimationFrame(tick);
        else { shownValue.current = value; el.dataset.counting = "done"; }
      };
      raf = requestAnimationFrame(tick);
    };
    if (shownValue.current !== null) {
      if (shownValue.current !== value) run(shownValue.current);
      return () => cancelAnimationFrame(raf);
    }
    v.dataset.now = formatCount(from, f);
    el.dataset.counting = "wait";
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      run(from);
    }, { threshold: 0.4 });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); if (shownValue.current === null) { v.dataset.now = formatCount(value, f); delete el.dataset.counting; } };
  }, [value, from, duration, reduced, decimals, prefix, suffix, locale]);

  return (
    <span ref={root} className={`cc-count ${className ?? ""}`}>
      <span className="sr-only">{final}</span>
      <span className="cc-count__ghost" aria-hidden="true" data-final={final} />
      <span ref={vis} className="cc-count__vis" aria-hidden="true" data-now={final} />
    </span>
  );
}
