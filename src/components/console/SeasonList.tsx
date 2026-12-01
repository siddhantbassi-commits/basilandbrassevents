"use client";
import "./console.css";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, CalendarClock, FlaskConical, Mail, Plus, RefreshCw, Users } from "lucide-react";
import type { RunPhase, RunSummary } from "@/lib/types";
import { fetchRuns } from "@/lib/client/api";
import { Chip, Notice, useInterval } from "./ui";
import Segmented from "@/components/motion/Segmented";
import Tilt from "@/components/motion/Tilt";
import CountUp from "@/components/motion/CountUp";
import { SkeletonCards } from "@/components/motion/Skeleton";
import { staggerDelay } from "@/components/motion/ease";
import { PHASE_LABEL, istStamp, safeName } from "./fmt";

export function sortNewestFirst(list: RunSummary[]): RunSummary[] {
  return [...list].sort((a, b) => b.startedAt - a.startedAt);
}

const TONE: Record<RunPhase, "attending" | "waitlisted" | "declined" | "noreply"> = { OPEN: "attending", CLOSING: "waitlisted", CLOSED: "declined", CANCELLED: "noreply" };

export default function SeasonList() {
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"ALL" | RunPhase>("ALL");
  const [updated, setUpdated] = useState<number | null>(null);

  const load = useCallback(async () => {
    const r = await fetchRuns(100);
    if (r.ok) { setRuns(sortNewestFirst(r.events)); setError(null); setUpdated(Date.now()); } else setError(r.message);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useInterval(() => void load(), 10000);

  const shown = useMemo(() => (runs ?? []).filter((r) => filter === "ALL" || r.phase === filter), [runs, filter]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { ALL: runs?.length ?? 0 };
    for (const r of runs ?? []) c[r.phase] = (c[r.phase] ?? 0) + 1;
    return c;
  }, [runs]);

  return (
    <div>
      <div className="cx-row cx-row--between" style={{ marginBottom: "var(--s4)" }}>
        <Segmented<"ALL" | RunPhase>
          label="Filter events by phase"
          value={filter}
          onChange={setFilter}
          options={(["ALL", "OPEN", "CLOSED", "CANCELLED"] as const).map((p) => ({ value: p, label: `${p === "ALL" ? "All" : PHASE_LABEL[p]} (${counts[p] ?? 0})` }))}
        />
        <div className="cx-row">
          <button type="button" className="cx-btn cx-btn--ghost cx-btn--sm" onClick={() => void load()}><RefreshCw size={16} aria-hidden="true" /> Refresh</button>
          <Link href="/green-room" className="cx-btn cx-btn--gold cx-btn--sm"><Plus size={16} aria-hidden="true" /> New event</Link>
        </div>
      </div>
      {error ? <Notice tone="error" role="alert" title="Could not load the season">{error}</Notice> : null}
      <p className="cx-small cx-muted" role="status" aria-live="polite">{updated ? `Updates every 10 seconds. Last checked ${istStamp(updated)}.` : ""}</p>

      {runs === null && !error ? (
        <SkeletonCards n={4} label="Loading events" />
      ) : null}

      {runs && runs.length === 0 ? (
        <div className="cx-empty cc-swap">
          <h2>The season has not begun</h2>
          <p className="cx-muted" style={{ maxWidth: "50ch", margin: "0 auto var(--s4)" }}>No event has been uploaded yet. Bring a guest roster to the Green Room, or watch a sample show play out in under a minute.</p>
          <div className="cx-row" style={{ justifyContent: "center" }}>
            <Link href="/green-room" className="cx-btn cx-btn--gold">Upload a roster</Link>
            <Link href="/demo" className="cx-btn cx-btn--ghost">Run a sample show</Link>
          </div>
        </div>
      ) : null}

      {runs && runs.length > 0 && shown.length === 0 ? <div className="cx-empty cc-swap"><p>No {PHASE_LABEL[filter as RunPhase].toLowerCase()} events.</p></div> : null}

      <ul className="cx-grid cx-grid--season" style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {shown.map((r, i) => {
          const pct = r.capacity > 0 ? Math.min(100, Math.round((r.headcount / r.capacity) * 100)) : 0;
          const full = r.headcount >= r.capacity;
          return (
            <li key={r.runId} className="cc-enter" style={{ animationDelay: `${staggerDelay(i, 70, 560)}ms` }}>
              <Tilt style={{ height: "100%", borderRadius: "var(--r-md)" }}>
              <article className="cx-panel" style={{ height: "100%", display: "flex", flexDirection: "column", gap: "var(--s3)" }}>
                <div className="cx-row cx-row--between" style={{ alignItems: "flex-start" }}>
                  <div style={{ minWidth: 0 }}>
                    <h2 style={{ fontSize: "1.5rem", margin: 0, overflowWrap: "anywhere" }}>{safeName(r.eventName)}</h2>
                    <span className="cx-mono cx-muted">{r.eventId}</span>
                  </div>
                  <Chip tone={TONE[r.phase]}>{PHASE_LABEL[r.phase]}</Chip>
                </div>
                <div>
                  <div className="cx-row cx-row--between cx-small" style={{ marginBottom: 6 }}>
                    <span><strong><CountUp value={r.headcount} duration={900} /></strong> of {r.capacity} seats{r.phase === "OPEN" ? " so far" : ""}</span>
                    <span className="cx-muted">{pct}%{full ? " · full" : ""}</span>
                  </div>
                  <div className={`cx-meter ${full ? "cx-meter--waitlist" : ""}`} role="img" aria-label={`${r.headcount} of ${r.capacity} seats filled`}><span className="cc-fill" style={{ transform: `scaleX(${pct / 100})` }} /></div>
                </div>
                <div className="cx-row cx-small cx-muted" style={{ gap: "var(--s2) var(--s4)" }}>
                  <span><Users size={14} aria-hidden="true" style={{ verticalAlign: "-2px" }} /> {r.guests} invited</span>
                  <span><CalendarClock size={14} aria-hidden="true" style={{ verticalAlign: "-2px" }} /> {r.phase === "CLOSED" ? "Closed" : r.phase === "CANCELLED" ? "Cancelled" : "Closes"} {istStamp(r.closesAt)}</span>
                  <span>{r.mailMode === "sandbox" ? <><FlaskConical size={14} aria-hidden="true" style={{ verticalAlign: "-2px" }} /> Sandbox mail</> : <><Mail size={14} aria-hidden="true" style={{ verticalAlign: "-2px" }} /> Live mail</>}</span>
                </div>
                <div style={{ marginTop: "auto" }}>
                  <Link href={`/events/${encodeURIComponent(r.runId)}`} className="cx-btn cx-btn--ghost cx-btn--sm" aria-label={`Open the Stage for ${safeName(r.eventName)}`}>Open the Stage <ArrowRight size={16} aria-hidden="true" /></Link>
                </div>
              </article>
              </Tilt>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
