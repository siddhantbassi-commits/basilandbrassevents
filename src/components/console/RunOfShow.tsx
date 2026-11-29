"use client";
import "./console.css";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { Clock } from "lucide-react";
import type { MessageRecord, RunView } from "@/lib/types";
import { fetchMessages } from "@/lib/client/api";
import { Notice, Spinner, useInterval } from "./ui";
import { buildLanes, makeScale, markersFor, nowFraction, realSecondsLeft, type LaneEvent } from "./timeline";
import { KIND_LABEL, durationWords, istClock, safeName } from "./fmt";

const LABEL_W = 150;
const RIGHT = 24;
const W = 980;
const ROW = 24;
const TOP = 112;

export default function RunOfShow({ view, runId }: { view: View; runId: string; onChanged?: () => void }) {
  const uid = useId();
  const [msgs, setMsgs] = useState<MessageRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [onlyReplied, setOnlyReplied] = useState(false);
  const [picked, setPicked] = useState<{ guest: string; e: LaneEvent } | null>(null);

  const load = useCallback(async () => {
    const r = await fetchMessages(runId);
    if (r.ok) { setMsgs(r.messages); setError(null); } else setError(r.message);
  }, [runId]);
  useEffect(() => { void load(); }, [load, view.counts.emailsSent, view.counts.repliesReceived, view.run.phase]);
  useInterval(() => { if (view.open) void load(); }, 4000);

  const { run } = view;
  const scale = useMemo(() => makeScale(run.startedAt, run.closesAt, LABEL_W, W - RIGHT), [run.startedAt, run.closesAt]);
  const markers = useMemo(() => markersFor(run), [run]);
  const lanesAll = useMemo(() => buildLanes(run, view.outcome.rows, msgs ?? []), [run, view.outcome.rows, msgs]);
  const lanes = useMemo(() => (onlyReplied ? lanesAll.filter((l) => l.events.some((e) => e.dir === "IN")) : lanesAll), [lanesAll, onlyReplied]);
  const H = TOP + lanes.length * ROW + 16;
  const finished = run.phase === "CLOSED" || run.phase === "CANCELLED";
  const frac = finished ? 1 : nowFraction(run, view.now);
  const nowX = scale.x(run.startedAt + frac * (run.closesAt - run.startedAt));
  const ticks = useMemo(() => {
    const n = 6;
    return Array.from({ length: n + 1 }, (_, i) => run.startedAt + ((run.closesAt - run.startedAt) * i) / n);
  }, [run.startedAt, run.closesAt]);
  const left = realSecondsLeft(run, view.now);
  const totals = useMemo(() => ({
    out: lanesAll.reduce((n, l) => n + l.events.filter((e) => e.dir === "OUT").length, 0),
    inn: lanesAll.reduce((n, l) => n + l.events.filter((e) => e.dir === "IN").length, 0),
  }), [lanesAll]);

  return (
    <div id="run-of-show">
      <div className="cx-row cx-row--between" style={{ marginBottom: "var(--s3)" }}>
        <p className="cx-muted" style={{ margin: 0, maxWidth: "70ch" }}>
          The RSVP window from the first email to the close. Each row is one guest: a diamond is an email we sent, a circle is a reply that came in.
          {run.clockSpeed > 1 ? ` Demo clock: one real second is ${run.clockSpeed} seconds of event time, so times below are the event's own clock.` : ""}
        </p>
        <label className="cx-check"><input type="checkbox" checked={onlyReplied} onChange={(e) => setOnlyReplied(e.target.checked)} /> Only guests who replied</label>
      </div>
      {error ? <Notice tone="error" role="alert">{error}</Notice> : null}
      {msgs === null && !error ? <Spinner label="Drawing the run of show" /> : null}
      <div className="cx-panel cx-panel--tight">
        <div className="cx-scroll-x">
          <svg className="cx-chart" viewBox={`0 0 ${W} ${H}`} style={{ minWidth: 760 }} role="group" aria-labelledby={`${uid}-t`}>
            <title id={`${uid}-t`}>Run of show timeline for {run.eventName}: {totals.out} emails sent and {totals.inn} replies received across {lanesAll.length} guests</title>
            {/* axis */}
            <line className="axis" x1={LABEL_W} x2={W - RIGHT} y1={TOP - 8} y2={TOP - 8} />
            {ticks.map((t, i) => (
              <g key={i}>
                <line className="grid" x1={scale.x(t)} x2={scale.x(t)} y1={TOP - 8} y2={H - 8} />
                {markers.some((m) => Math.abs(scale.x(m.at) - scale.x(t)) < 44) ? null : <text x={scale.x(t)} y={TOP - 14} fontSize="11" textAnchor={i === 0 ? "start" : i === ticks.length - 1 ? "end" : "middle"} className="muted">{istClock(t)}</text>}
              </g>
            ))}
            {/* elapsed shading */}
            <rect x={LABEL_W} y={TOP - 8} width={Math.max(0, nowX - LABEL_W)} height={Math.max(0, H - TOP)} fill="var(--brass)" opacity="0.07" />
            {/* markers */}
            {markers.map((m, i) => {
              const x = scale.x(m.at);
              const above = i % 2 === 0;
              return (
                <g key={m.key}>
                  <line x1={x} x2={x} y1={above ? 18 : 34} y2={H - 8} stroke={m.kind === "close" ? "var(--danger)" : "var(--brass-bright)"} strokeWidth={m.kind === "close" ? 2.5 : 1.5} strokeDasharray={m.kind === "reminder" ? "5 4" : undefined} />
                  <text x={Math.min(Math.max(x, LABEL_W + 30), W - 70)} y={above ? 14 : 48} fontSize="12" fontWeight="700" textAnchor={m.kind === "close" ? "end" : "middle"} style={{ fill: m.kind === "close" ? "var(--danger)" : "var(--brass-bright)" }}>{m.label}</text>
                  <text x={Math.min(Math.max(x, LABEL_W + 30), W - 70)} y={above ? 28 : 62} fontSize="11" textAnchor={m.kind === "close" ? "end" : "middle"} className="muted">{istClock(m.at)}</text>
                </g>
              );
            })}
            {/* lanes */}
            {lanes.map((l, i) => {
              const y = TOP + i * ROW + ROW / 2;
              return (
                <g key={l.guestId}>
                  {i % 2 === 0 ? <rect x={0} y={y - ROW / 2} width={W} height={ROW} fill="var(--bg-sunken)" opacity="0.55" /> : null}
                  <text x={8} y={y + 4} fontSize="12" style={{ fill: l.vip ? "var(--brass-bright)" : "var(--text)" }}>
                    {l.vip ? "★ " : ""}{safeName(l.name).slice(0, 19)}{l.name.length > 19 ? "…" : ""}
                  </text>
                  <line x1={LABEL_W} x2={W - RIGHT} y1={y} y2={y} stroke="var(--line)" strokeWidth="1" />
                  {l.events.map((e) => {
                    const x = scale.x(e.at);
                    const label = `${safeName(l.name)}: ${e.dir === "OUT" ? "sent" : "received"} ${KIND_LABEL[e.kind]} at ${istClock(e.at)}${e.late ? ", after the window closed" : ""}`;
                    const sel = picked?.e.id === e.id;
                    return (
                      <g key={e.id} tabIndex={0} role="button" aria-label={label} onClick={() => setPicked({ guest: l.guestId, e })} onKeyDown={(ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); setPicked({ guest: l.guestId, e }); } }} style={{ cursor: "pointer" }}>
                        <title>{label}</title>
                        {e.dir === "OUT" ? (
                          <path d={`M${x} ${y - 6} L${x + 6} ${y} L${x} ${y + 6} L${x - 6} ${y} Z`} fill={e.kind === "INITIAL" ? "var(--brass)" : e.kind === "REMINDER" ? "var(--waitlist)" : e.kind === "CLARIFY" ? "var(--pending)" : "var(--ivory-dim)"} stroke="var(--bg)" strokeWidth={sel ? 3 : 1} />
                        ) : (
                          <circle cx={x} cy={y} r={sel ? 7 : 5.5} fill={e.late ? "none" : "var(--attending)"} stroke={e.late ? "var(--danger)" : "var(--bg)"} strokeWidth={e.late ? 2 : 1} strokeDasharray={e.late ? "2 2" : undefined} />
                        )}
                      </g>
                    );
                  })}
                </g>
              );
            })}
            {/* now */}
            {!finished ? (
              <g>
                <line x1={nowX} x2={nowX} y1={TOP - 8} y2={H - 8} stroke="var(--attending)" strokeWidth="2.5" />
                <rect x={Math.min(Math.max(nowX - 22, LABEL_W), W - RIGHT - 44)} y={TOP - 46} width="44" height="16" rx="8" fill="var(--attending)" />
                <text x={Math.min(Math.max(nowX, LABEL_W + 22), W - RIGHT - 22)} y={TOP - 34} fontSize="11" fontWeight="700" textAnchor="middle" style={{ fill: "#fff" }}>Now</text>
              </g>
            ) : null}
          </svg>
        </div>
        <ul className="cx-legend" aria-label="Legend">
          <li><svg width="14" height="14" aria-hidden="true"><path d="M7 1 L13 7 L7 13 L1 7Z" fill="var(--brass)" /></svg> First email</li>
          <li><svg width="14" height="14" aria-hidden="true"><path d="M7 1 L13 7 L7 13 L1 7Z" fill="var(--waitlist)" /></svg> Reminder</li>
          <li><svg width="14" height="14" aria-hidden="true"><path d="M7 1 L13 7 L7 13 L1 7Z" fill="var(--pending)" /></svg> Clarifying question</li>
          <li><svg width="14" height="14" aria-hidden="true"><circle cx="7" cy="7" r="5.5" fill="var(--attending)" /></svg> Reply</li>
          <li><svg width="14" height="14" aria-hidden="true"><circle cx="7" cy="7" r="5" fill="none" stroke="var(--danger)" strokeWidth="2" strokeDasharray="2 2" /></svg> Late reply (never counted)</li>
        </ul>
      </div>
      <div className="cx-row" style={{ marginTop: "var(--s3)" }} aria-live="polite">
        <Clock size={16} aria-hidden="true" />
        {finished ? <span>{run.phase === "CLOSED" ? "The window has closed." : "This run was cancelled."}</span> : <span>{durationWords(left)} of real time until the window closes{run.clockSpeed > 1 ? ` (${durationWords((run.closesAt - view.now) / 1000)} on the event clock)` : ""}.</span>}
      </div>
      {picked ? (
        <div className="cx-panel cx-panel--tight" style={{ marginTop: "var(--s3)" }} role="status">
          <strong>{safeName(view.outcome.rows.find((r) => r.guestId === picked.guest)?.name ?? picked.guest)}</strong>: {picked.e.dir === "OUT" ? "we sent" : "they sent"} a {KIND_LABEL[picked.e.kind].toLowerCase()} at {istClock(picked.e.at)}
          {(() => { const m = (msgs ?? []).find((x) => x.id === picked.e.id); return m ? <pre className="cx-mailitem__body" style={{ borderRadius: 8, marginTop: 8 }}>{`Subject: ${m.subject}\n\n${m.body}`}</pre> : null; })()}
        </div>
      ) : null}
      <details style={{ marginTop: "var(--s4)" }}>
        <summary className="cx-btn cx-btn--link" style={{ display: "inline-flex" }}>The same timeline as text</summary>
        <ul>
          {markers.map((m) => <li key={m.key}>{m.label}: {istClock(m.at)}</li>)}
          <li>{totals.out} emails sent, {totals.inn} replies received so far.</li>
        </ul>
      </details>
    </div>
  );
}

type View = import("@/lib/types").RunView;
