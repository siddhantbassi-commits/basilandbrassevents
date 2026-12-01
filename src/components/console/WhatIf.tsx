"use client";
import "./console.css";
import { useId, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Crown, RotateCcw } from "lucide-react";
import type { RunView } from "@/lib/types";
import { allocate, type Party } from "@/lib/engine/client";
import { Chip, Notice } from "./ui";
import { safeName } from "./fmt";

/** The real seating rule, in the browser, for any capacity. Pure: used by the component and the tests. */
export function simulate(rows: RunView["outcome"]["rows"], capacity: number) {
  const parties: Party[] = rows
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r.requestedSeats >= 1 && (r.phase === "COMING" || r.status === "ATTENDING" || r.status === "WAITLISTED"))
    .map(({ r, i }) => ({ guestId: r.guestId, vip: r.vip, seats: r.requestedSeats, decidedAt: r.decidedAt ?? Number.MAX_SAFE_INTEGER, idx: i + 1 }));
  return allocate(capacity, parties);
}

export default function WhatIf({ view }: { view: RunView; runId?: string; onChanged?: () => void }) {
  const uid = useId();
  const { rows, capacity: real } = view.outcome;
  const wanted = useMemo(() => rows.reduce((n, r) => n + (r.requestedSeats > 0 && (r.phase === "COMING" || r.status !== "NO_REPLY") && r.status !== "DECLINED" ? r.requestedSeats : 0), 0), [rows]);
  const max = Math.max(real + 20, Math.ceil(wanted * 1.1), 10);
  const [cap, setCap] = useState(real);
  const sim = useMemo(() => simulate(rows, cap), [rows, cap]);
  const base = useMemo(() => simulate(rows, real), [rows, real]);
  const byId = useMemo(() => new Map(rows.map((r) => [r.guestId, r])), [rows]);
  const baseSeated = useMemo(() => new Set(base.seated.map((s) => s.guestId)), [base]);
  const simSeated = useMemo(() => new Set(sim.seated.map((s) => s.guestId)), [sim]);
  const matches = view.outcome.rows.every((r) => (r.status === "ATTENDING") === baseSeated.has(r.guestId) || r.status === "NO_REPLY" || r.status === "DECLINED");
  const gained = sim.seated.filter((s) => !baseSeated.has(s.guestId));
  const lost = base.seated.filter((s) => !simSeated.has(s.guestId));

  return (
    <div id="what-if">
      <Notice tone="info" title="A thought experiment. It saves nothing.">
        <p>Drag the slider to see who would be seated or waitlisted in a bigger or smaller room, using the same seating rule the real run uses. The real capacity stays {real}.</p>
      </Notice>
      <div className="cx-panel" style={{ marginTop: "var(--s4)" }}>
        <div className="cx-row cx-row--between">
          <label htmlFor={`${uid}-r`} className="cx-label" style={{ fontSize: "1rem" }}>What if the room held <output htmlFor={`${uid}-r`} style={{ color: "var(--brass-bright)", fontSize: "1.4rem", fontFamily: "var(--font-display)" }}>{cap}</output> seats?</label>
          <div className="cx-row">
            <button type="button" className="cx-btn cx-btn--ghost cx-btn--sm" onClick={() => setCap((c) => Math.max(0, c - 1))} aria-label="1, one seat fewer"><ArrowDown size={16} aria-hidden="true" /> 1</button>
            <button type="button" className="cx-btn cx-btn--ghost cx-btn--sm" onClick={() => setCap((c) => Math.min(max, c + 1))} aria-label="1, one seat more"><ArrowUp size={16} aria-hidden="true" /> 1</button>
            <button type="button" className="cx-btn cx-btn--ghost cx-btn--sm" onClick={() => setCap(real)} disabled={cap === real}><RotateCcw size={16} aria-hidden="true" /> Back to {real}</button>
          </div>
        </div>
        <input id={`${uid}-r`} type="range" min={0} max={max} step={1} value={cap} onChange={(e) => setCap(Number(e.target.value))} style={{ width: "100%", accentColor: "var(--brass)", minHeight: 44 }} aria-valuetext={`${cap} seats`} />
        <div className="cx-row cx-row--between cx-small cx-muted"><span>0</span><span>real capacity {real}</span><span>{max}</span></div>
        <div className="cx-grid cx-grid--3" style={{ marginTop: "var(--s4)" }} aria-live="polite">
          <div className="cx-stat"><b>{sim.used}</b><span>of {cap} seats used</span></div>
          <div className="cx-stat"><b>{sim.seated.length}</b><span>parties seated</span></div>
          <div className="cx-stat"><b>{sim.waitlisted.length}</b><span>parties waitlisted{sim.waitlisted.length ? ` (${sim.waitlisted.reduce((n, w) => n + w.seats, 0)} people)` : ""}</span></div>
        </div>
        <div className="cx-meter" style={{ marginTop: "var(--s3)" }} role="img" aria-label={`${sim.used} of ${cap} seats used`}><span style={{ width: `${cap === 0 ? 0 : Math.min(100, (sim.used / cap) * 100)}%` }} /></div>
        {cap !== real ? (
          <p className="cx-small" style={{ marginTop: "var(--s3)" }}>
            Compared with the real room of {real}: {gained.length} {gained.length === 1 ? "party" : "parties"} newly seated, {lost.length} newly waitlisted.
          </p>
        ) : <p className="cx-small cx-muted" style={{ marginTop: "var(--s3)" }}>{matches ? "This matches the live seating exactly." : "Small differences from the live seating come from the host's hand-made decisions, which are not re-applied here."}</p>}
      </div>

      <div className="cx-split" style={{ marginTop: "var(--s4)" }}>
        <section aria-labelledby={`${uid}-s`}>
          <h3 id={`${uid}-s`}>Seated at {cap}</h3>
          {sim.seated.length === 0 ? <p className="cx-muted">Nobody.</p> : (
            <ol className="cx-small" style={{ paddingLeft: "1.4em", margin: 0 }}>
              {sim.seated.map((s) => {
                const r = byId.get(s.guestId)!;
                return <li key={s.guestId} style={{ padding: "3px 0" }}>{safeName(r.name)} {r.vip ? <Crown size={12} aria-label="VIP" style={{ color: "var(--brass-bright)" }} /> : null} <span className="cx-muted">({s.seats})</span>{!baseSeated.has(s.guestId) ? <> <Chip tone="attending">gains a seat</Chip></> : null}</li>;
              })}
            </ol>
          )}
        </section>
        <section aria-labelledby={`${uid}-w`}>
          <h3 id={`${uid}-w`}>Waitlisted at {cap}</h3>
          {sim.waitlisted.length === 0 ? <p className="cx-muted">Nobody. Everyone who said yes fits.</p> : (
            <ol className="cx-small" style={{ paddingLeft: "1.4em", margin: 0 }}>
              {sim.waitlisted.map((s) => {
                const r = byId.get(s.guestId)!;
                return <li key={s.guestId} style={{ padding: "3px 0" }}>{safeName(r.name)} <span className="cx-muted">(party of {s.seats})</span>{baseSeated.has(s.guestId) ? <> <Chip tone="waitlisted">loses the seat</Chip></> : null}</li>;
              })}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}
