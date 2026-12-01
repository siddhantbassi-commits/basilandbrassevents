"use client";
import { useEffect, useRef, useState } from "react";
import { animate, motion } from "motion/react";
import { Check, Crown, Hourglass, MailX, X as XIcon, Armchair } from "lucide-react";
import type { RunView } from "@/lib/types";
import { formatIst } from "@/lib/engine/client";
import { DIET_META, DietIcon } from "./DietIcon";
import { formatCountdown, spokenCountdown, windowProgress } from "./time";

/** A number that ticks to its new value. Reduced motion: it just changes. */
export function AnimatedNumber({ value, reduced }: { value: number; reduced: boolean }) {
  const [shown, setShown] = useState(value);
  const prev = useRef(value);
  useEffect(() => {
    if (reduced || prev.current === value) {
      prev.current = value;
      setShown(value);
      return;
    }
    const controls = animate(prev.current, value, { duration: 0.7, ease: "easeOut", onUpdate: (v) => setShown(Math.round(v)) });
    prev.current = value;
    return () => controls.stop();
  }, [value, reduced]);
  return <span aria-hidden="true">{shown}</span>;
}

/** A small burst of brass sparks around whatever it is placed in (position: relative parent). */
export function Sparks({ delay = 0 }: { delay?: number }) {
  const n = 20;
  return (
    <span className="stg-sparks" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => {
        const a = (i / n) * Math.PI * 2 + (i % 2) * 0.15;
        const d = 52 + (i % 4) * 18;
        const size = 3 + (i % 3);
        return (
          <motion.span
            key={i}
            className="stg-spark"
            style={{ width: size, height: size }}
            initial={{ x: 0, y: 0, opacity: 0, scale: 1 }}
            animate={{ x: Math.cos(a) * d, y: Math.sin(a) * d * 0.8, opacity: [0, 1, 0], scale: [1, 1.2, 0.2] }}
            transition={{ duration: 0.95 + (i % 4) * 0.12, delay: delay + (i % 3) * 0.04, ease: "easeOut", times: [0, 0.2, 1] }}
          />
        );
      })}
    </span>
  );
}

const PHASE_WORD: Record<string, string> = { OPEN: "Open", CLOSING: "Closing", CLOSED: "Closed", CANCELLED: "Cancelled" };

/** The proscenium arch: event name, closing countdown and live headcount. */
export function Proscenium({ view, now, reduced, landing }: { view: RunView; now: number; reduced: boolean; landing: boolean }) {
  const { run, outcome } = view;
  const closed = run.phase === "CLOSED";
  const cancelled = run.phase === "CANCELLED";
  const remaining = run.closesAt - now;
  const progress = windowProgress(run.startedAt, run.closesAt, now);
  let countdown: string;
  let spoken: string;
  if (closed) {
    countdown = formatIst(run.closedAt ?? run.closesAt);
    spoken = `Closed ${countdown}`;
  } else if (cancelled) {
    countdown = "Cancelled";
    spoken = "Cancelled";
  } else if (remaining <= 0) {
    countdown = "Closing…";
    spoken = "Closing now";
  } else {
    countdown = formatCountdown(remaining);
    spoken = `Closes in ${spokenCountdown(remaining)}`;
  }
  return (
    <div className="stg-arch" data-phase={run.phase}>
      <div className="stg-arch-inner">
        <div className="stg-arch-side stg-arch-left">
          <span className="stg-label">{closed ? "Window closed" : cancelled ? "Run" : "Window closes in"}</span>
          <span className="stg-clock" role="timer" aria-label={spoken}>{countdown}</span>
          {!closed && !cancelled && (
            <span className="stg-progress" aria-hidden="true"><span style={{ width: `${Math.round(progress * 100)}%` }} /></span>
          )}
          {run.clockSpeed > 1 && <span className="stg-demo">Demo clock ×{run.clockSpeed}</span>}
        </div>
        <div className="stg-arch-mid">
          <span className="stg-label">{closed ? "The curtain call" : "Now playing"}</span>
          <p className="stg-title">{run.eventName}</p>
          <p className="stg-sub">{run.eventId} · {PHASE_WORD[run.phase] ?? run.phase}</p>
        </div>
        <div className="stg-arch-side stg-arch-right">
          <span className="stg-label">{closed ? "Final headcount" : "Headcount now"}</span>
          <span className={`stg-count ${landing ? "stg-count-land" : ""}`}>
            <AnimatedNumber value={outcome.totalHeadcount} reduced={reduced} />
            <span className="stg-count-of"> / {outcome.capacity}</span>
            {landing && <Sparks delay={1.05} />}
          </span>
          <span className="sr-only" role="status">{outcome.totalHeadcount} of {outcome.capacity} seats taken</span>
        </div>
      </div>
    </div>
  );
}

function Swatch({ children, ring, dashed }: { children?: React.ReactNode; ring?: string; dashed?: boolean }) {
  return (
    <span className="stg-sw" style={{ borderColor: ring ?? "var(--line-strong)", borderStyle: dashed ? "dashed" : "solid" }}>
      {children}
    </span>
  );
}

export function Legend({ showArrived = false }: { showArrived?: boolean }) {
  return (
    <div className="stg-legend" aria-label="Legend">
      <ul>
        <li><Swatch><Armchair size={12} aria-hidden="true" /></Swatch> Empty seat</li>
        <li><Swatch ring="var(--brass-bright)" dashed><Crown size={12} aria-hidden="true" /></Swatch> Held for a silent VIP</li>
        <li><Swatch ring="var(--attending)"><Check size={12} strokeWidth={3} aria-hidden="true" /></Swatch> Attending</li>
        <li><Swatch ring="var(--brass)" dashed>+1</Swatch> Plus-one seat (&ldquo;guest of&rdquo;)</li>
        <li><Swatch ring="var(--waitlist)"><Hourglass size={12} strokeWidth={3} aria-hidden="true" /></Swatch> Waitlisted, in the wings</li>
        <li><Swatch ring="var(--declined)"><XIcon size={12} strokeWidth={3} aria-hidden="true" /></Swatch> Declined</li>
        <li><Swatch ring="var(--noreply)"><MailX size={12} strokeWidth={3} aria-hidden="true" /></Swatch> No reply</li>
        <li><Swatch ring="var(--brass-bright)"><Crown size={12} aria-hidden="true" /></Swatch> VIP</li>
        {showArrived && <li><Swatch ring="var(--brass-bright)"><Check size={12} strokeWidth={3} aria-hidden="true" /></Swatch> Arrived: brass glow and a check</li>}
      </ul>
      <details className="stg-diet-key">
        <summary>Dietary icons</summary>
        <ul>
          {Object.keys(DIET_META).map((l) => (
            <li key={l}><DietIcon label={l} size={15} /> {l}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
