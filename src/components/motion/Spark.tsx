"use client";
import { useMemo } from "react";
import { sparkParticles } from "./ease";

/**
 * A small burst of brass particles for a confirmation (a reply delivered, a headcount stamped). Put it inside a
 * `position: relative` parent and bump `burst` each time it should fire. Decorative and pointer-transparent; with reduced
 * motion the CSS hides it entirely.
 */
export default function Spark({ burst, count = 12, radius = 46, seed }: { burst: number; count?: number; radius?: number; seed?: number }) {
  const parts = useMemo(() => sparkParticles(count, radius, seed ?? burst + 3), [count, radius, seed, burst]);
  if (burst <= 0) return null;
  return (
    <span className="cc-spark" aria-hidden="true" key={burst}>
      {parts.map((p, i) => (
        <i key={i} data-tone={p.tone} style={{ ["--dx" as string]: `${p.dx}px`, ["--dy" as string]: `${p.dy}px`, ["--sz" as string]: `${p.size}px`, ["--rot" as string]: `${p.rotate}deg`, animationDelay: `${p.delay}ms` }} />
      ))}
    </span>
  );
}
