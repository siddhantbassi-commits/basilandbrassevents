"use client";
import { useRef, type ReactNode } from "react";
import { useInViewOnce } from "./hooks";

/**
 * Mounts heavy children (the animated diagrams) only when they are about to scroll into view (260px early, so the visitor
 * never sees the swap). Until then it holds the space they will take: the stage at its aspect-ratio plus `extra` px for the
 * controls, so nothing shifts. `ratio` is width / height on wide screens, `ratioSm` below 640px.
 */
export default function LazyMount({ children, ratio, ratioSm, extra = 150, label = "Drawing the illustration", rootMargin = "260px", className = "" }: { children: ReactNode; ratio: number; ratioSm?: number; extra?: number; label?: string; rootMargin?: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useInViewOnce(ref, rootMargin);
  return (
    <div ref={ref} className={`cc-lazy ${className}`} data-seen={seen ? "1" : "0"}>
      {seen ? children : (
        <div className="cc-lazy__ph" style={{ ["--ratio" as string]: ratio, ["--ratio-sm" as string]: ratioSm ?? ratio, ["--extra" as string]: `${extra}px` }}>
          <span className="cc-lazy__hint">{label}…</span>
        </div>
      )}
    </div>
  );
}
