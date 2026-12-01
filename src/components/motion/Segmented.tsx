"use client";
import { m } from "motion/react";
import { useId, type ReactNode } from "react";
import { useReducedMotionPref } from "./hooks";

export interface SegOption<V extends string> { value: V; label: ReactNode; title?: string }

/**
 * A row of toggle buttons (aria-pressed) with a brass pill that slides to the chosen one. Used for filters, where the
 * choice swaps a list rather than a panel (so these are buttons, not tabs).
 */
export default function Segmented<V extends string>({ value, options, onChange, label, className = "" }: { value: V; options: SegOption<V>[]; onChange: (v: V) => void; label: string; className?: string }) {
  const uid = useId();
  const reduced = useReducedMotionPref();
  return (
    <div className={`cc-seg ${className}`} role="group" aria-label={label}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={o.value} type="button" className="cc-seg__btn" aria-pressed={on} title={o.title} onClick={() => onChange(o.value)}>
            {on ? <m.span layoutId={`${uid}-seg`} className="cc-seg__pill" transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 520, damping: 40, mass: 0.8 }} /> : null}
            <span className="cc-seg__label">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}
