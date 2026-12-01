"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Spark from "@/components/motion/Spark";
import { useReducedMotionPref } from "@/components/motion/hooks";

/**
 * An envelope that really flies from one element to another (the reply form to the top of the mail list). It measures both
 * rectangles when fired, then animates only transform and opacity along a gentle arc, tips the flap open as it lands and
 * bursts a few brass sparks. Purely a flourish: the mail is already stored and shown, so nothing waits on it. Reduced
 * motion: nothing flies; the new row simply appears.
 *
 *   const { fly, layer } = useMailFlight();   …   fly(fromEl, toEl, { onLand })   …   {layer}
 */
export function useMailFlight() {
  const reduced = useReducedMotionPref();
  const [flights, setFlights] = useState<{ id: number; x0: number; y0: number; dx: number; dy: number; onLand?: () => void }[]>([]);
  const next = useRef(1);
  const fly = useCallback((from: Element | null, to: Element | null, opts: { onLand?: () => void } = {}) => {
    if (reduced || !from || !to) { opts.onLand?.(); return; }
    const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
    const x0 = a.left + a.width / 2, y0 = a.top + a.height / 2;
    // aim at the top of the list, but keep the landing inside the window (the list's top may be scrolled away)
    const vw = window.innerWidth, vh = window.innerHeight;
    const x1 = Math.max(40, Math.min(vw - 40, b.left + Math.min(b.width / 2, 90)));
    const y1 = Math.max(100, Math.min(vh - 60, b.top + 24));
    setFlights((f) => [...f.slice(-2), { id: next.current++, x0, y0, dx: x1 - x0, dy: y1 - y0, onLand: opts.onLand }]);
  }, [reduced]);
  const done = useCallback((id: number) => setFlights((f) => f.filter((x) => x.id !== id)), []);
  const layer: ReactNode = flights.map((f) => <Flight key={f.id} {...f} onDone={() => done(f.id)} />);
  return { fly, layer };
}

function Flight({ x0, y0, dx, dy, onLand, onDone }: { id: number; x0: number; y0: number; dx: number; dy: number; onLand?: () => void; onDone: () => void }) {
  const el = useRef<HTMLDivElement>(null);
  const [burst, setBurst] = useState(0);
  useEffect(() => {
    const node = el.current;
    if (!node || typeof node.animate !== "function") { onLand?.(); onDone(); return; }
    const lift = Math.min(90, Math.abs(dx) * 0.18 + 40);
    const anim = node.animate([
      { transform: "translate(-50%,-50%) translate(0px,0px) scale(0.6) rotate(-8deg)", opacity: 0, offset: 0 },
      { transform: `translate(-50%,-50%) translate(${dx * 0.15}px,${-lift * 0.7}px) scale(1.15) rotate(-14deg)`, opacity: 1, offset: 0.2 },
      { transform: `translate(-50%,-50%) translate(${dx * 0.6}px,${dy * 0.6 - lift}px) scale(1) rotate(6deg)`, opacity: 1, offset: 0.62 },
      { transform: `translate(-50%,-50%) translate(${dx}px,${dy}px) scale(0.8) rotate(0deg)`, opacity: 0, offset: 1 },
    ], { duration: 780, easing: "cubic-bezier(0.45, 0, 0.25, 1)", fill: "forwards" });
    const land = setTimeout(() => { setBurst(1); onLand?.(); }, 680);
    anim.onfinish = () => setTimeout(onDone, 700);
    return () => { clearTimeout(land); anim.cancel(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <>
      <div ref={el} className="mf" style={{ left: x0, top: y0 }} aria-hidden="true">
        <svg viewBox="0 0 44 32" width="44" height="32">
          <rect x="2" y="3" width="40" height="26" rx="4" fill="var(--card)" stroke="var(--brass)" strokeWidth="2" />
          <path d="M3 5l19 14L41 5" fill="none" stroke="var(--brass)" strokeWidth="2" strokeLinejoin="round" />
          <circle cx="22" cy="19" r="3.4" fill="var(--velvet)" stroke="var(--brass-bright)" strokeWidth="1" />
        </svg>
      </div>
      <div className="mf mf--land" style={{ left: x0 + dx, top: y0 + dy }} aria-hidden="true"><Spark burst={burst} count={10} radius={34} /></div>
    </>
  );
}
