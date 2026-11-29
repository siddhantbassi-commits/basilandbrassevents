"use client";
import "./console.css";
import { useEffect, useMemo, useState } from "react";
import { Bot, Crown, ListChecks, MessageSquareQuote, Scale, Send, Wrench } from "lucide-react";
import type { MessageRecord, RunView } from "@/lib/types";
import { fetchMessages } from "@/lib/client/api";
import { Chip, Modal, Notice, Spinner, StatusChip } from "./ui";
import { INTENT_WORDS, useReadings, type ReadingRecord } from "./readings";
import { KIND_LABEL, istStamp, ruleForRow, safeName, toRunTime } from "./fmt";
import { dietaryWords } from "./tablePlan";

export interface WhyThisNumberProps {
  view: RunView;
  runId: string;
  guestId: string;
  onChanged?: () => void;
  /** Called when the drawer is dismissed. If omitted the drawer closes itself and reopens when `guestId` changes. */
  onClose?: () => void;
}

export default function WhyThisNumber({ view, runId, guestId, onClose }: WhyThisNumberProps) {
  const [closedLocally, setClosedLocally] = useState(false);
  useEffect(() => setClosedLocally(false), [guestId]);
  const row = view.outcome.rows.find((r) => r.guestId === guestId);
  const [msgs, setMsgs] = useState<MessageRecord[] | null>(null);
  const [msgError, setMsgError] = useState<string | null>(null);
  const readings = useReadings(runId, `${view.counts.repliesReceived}:${view.run.phase}`);

  useEffect(() => {
    let alive = true;
    setMsgs(null);
    void fetchMessages(runId, { guestId }).then((r) => {
      if (!alive) return;
      if (r.ok) { setMsgs(r.messages); setMsgError(null); } else setMsgError(r.message);
    });
    return () => { alive = false; };
  }, [runId, guestId, view.counts.repliesReceived, view.counts.emailsSent, view.run.phase]);

  const replies = useMemo(() => (msgs ?? []).filter((m) => m.direction === "IN").sort((a, b) => a.at - b.at), [msgs]);
  const sent = useMemo(() => (msgs ?? []).filter((m) => m.direction === "OUT").sort((a, b) => a.at - b.at), [msgs]);
  const mine = useMemo(() => (readings?.readings ?? []).filter((r) => r.guestId === guestId), [readings, guestId]);
  const byMessage = useMemo(() => new Map(mine.filter((r) => r.messageId).map((r) => [r.messageId as string, r])), [mine]);
  const decisions = useMemo(() => (readings?.decisions ?? []).filter((d) => d.guestId === guestId), [readings, guestId]);
  const close = () => { if (onClose) onClose(); else setClosedLocally(true); };
  const closed = view.run.phase === "CLOSED";

  if (!row) return null;
  return (
    <Modal
      open={!closedLocally}
      onClose={close}
      variant="drawer"
      title={safeName(row.name)}
      titleId={`why-${guestId}`}
      subtitle={
        <div className="cx-row" style={{ marginTop: 6 }}>
          <StatusChip status={row.status} extra={row.status === "ATTENDING" ? `${row.seats} ${row.seats === 1 ? "seat" : "seats"}` : row.status === "WAITLISTED" && row.waitlistPosition ? `#${row.waitlistPosition}` : undefined} />
          {row.vip ? <Chip tone="brass" icon={<Crown size={14} aria-hidden="true" />}>VIP</Chip> : null}
          {row.plusOneUnknown ? <Chip tone="waitlisted">Plus-one count unclear, seated alone</Chip> : null}
          <span className="cx-muted cx-small cx-mono">{row.guestId}</span>
        </div>
      }
    >
      <p className="cx-lede" style={{ marginBottom: "var(--s4)" }}>
        <strong style={{ color: "var(--text)" }}>Why this number:</strong> {row.reason}.
      </p>

      <div className="cx-split">
        <section aria-labelledby={`${guestId}-words`}>
          <h3 id={`${guestId}-words`}><MessageSquareQuote size={20} aria-hidden="true" style={{ verticalAlign: "-3px" }} /> In their own words</h3>
          {msgs === null && !msgError ? <Spinner label="Loading their messages" /> : null}
          {msgError ? <Notice tone="error" role="alert">{msgError}</Notice> : null}
          {msgs && replies.length === 0 ? (
            <p className="cx-muted">No reply from this guest yet. {sent.length > 0 ? `We have emailed them ${sent.length} ${sent.length === 1 ? "time" : "times"}.` : ""}</p>
          ) : null}
          <div className="cx-stack">
            {replies.map((m) => {
              const t = toRunTime(view.run, m.at);
              const late = t >= view.run.closesAt;
              return (
                <figure key={m.id} style={{ margin: 0 }}>
                  <figcaption className="cx-small cx-muted" style={{ marginBottom: 4 }}>
                    {istStamp(t)}{late ? " · arrived after the window closed, never counted" : ""}
                  </figcaption>
                  <blockquote className="cx-quote" style={{ margin: 0 }}>{m.body.trim() || "(empty message)"}</blockquote>
                </figure>
              );
            })}
          </div>
          {sent.length > 0 ? (
            <details style={{ marginTop: "var(--s4)" }}>
              <summary className="cx-btn cx-btn--link" style={{ display: "inline-flex" }}><Send size={14} aria-hidden="true" /> What we sent them ({sent.length})</summary>
              <ul className="cx-small" style={{ paddingLeft: "1.2em" }}>
                {sent.map((m) => <li key={m.id}>{istStamp(toRunTime(view.run, m.at))}: {KIND_LABEL[m.kind]}, {m.status}</li>)}
              </ul>
            </details>
          ) : null}
        </section>

        <section aria-labelledby={`${guestId}-understood`}>
          <h3 id={`${guestId}-understood`}><Bot size={20} aria-hidden="true" style={{ verticalAlign: "-3px" }} /> What was understood</h3>
          {replies.length === 0 ? <p className="cx-muted">Nothing to read yet.</p> : null}
          <div className="cx-stack">
            {replies.map((m) => {
              const rd = byMessage.get(m.id);
              return rd ? <ReadingCard key={m.id} rd={rd} /> : readings ? (
                <div key={m.id} className="cx-panel cx-panel--tight">
                  <p className="cx-small cx-muted" style={{ margin: 0 }}>
                    {toRunTime(view.run, m.at) >= view.run.closesAt ? "Stored after the close, so it was not read for counting." : "Not read yet, or ignored (for example an automatic reply)."}
                  </p>
                </div>
              ) : null;
            })}
            {replies.length > 0 && readings === undefined ? <Spinner label="Reading what they meant" /> : null}
            {replies.length > 0 && readings === null ? (
              <Notice tone="info">The per-reply reading (confidence and source) is not available right now. The current standing is below.</Notice>
            ) : null}
          </div>

          <h3 style={{ marginTop: "var(--s5)" }}><ListChecks size={20} aria-hidden="true" style={{ verticalAlign: "-3px" }} /> Where they stand now</h3>
          <dl className="cx-small" style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "6px 14px", margin: 0 }}>
            <dt className="cx-muted">Seats asked for</dt><dd style={{ margin: 0 }}>{row.requestedSeats || "none"}</dd>
            <dt className="cx-muted">Seats held</dt><dd style={{ margin: 0 }}>{row.seats}</dd>
            <dt className="cx-muted">Dietary</dt><dd style={{ margin: 0 }}>{row.dietary.length ? dietaryWords(row.dietary) : "none stated"}</dd>
            <dt className="cx-muted">Final answer at</dt><dd style={{ margin: 0 }}>{row.decidedAt ? istStamp(row.decidedAt) : "not final yet"}</dd>
          </dl>
        </section>
      </div>

      <section style={{ marginTop: "var(--s5)" }} aria-labelledby={`${guestId}-rule`}>
        <h3 id={`${guestId}-rule`}><Scale size={20} aria-hidden="true" style={{ verticalAlign: "-3px" }} /> The rule that decided it</h3>
        <Notice tone={row.status === "ATTENDING" ? "ok" : row.status === "WAITLISTED" ? "warn" : "info"}>
          <p>{ruleForRow(row, closed)}</p>
        </Notice>
        <p className="cx-small cx-muted" style={{ marginTop: "var(--s2)" }}>
          Seating rule (A4): VIPs first, then the order people replied in, then roster order. A party is seated only if it fits whole; the walk then continues, so a smaller party later in the queue may still fit.
        </p>
        {decisions.length > 0 ? (
          <>
            <h4 style={{ margin: "var(--s4) 0 var(--s2)", fontFamily: "var(--font-display)", fontSize: "1.15rem" }}><Wrench size={16} aria-hidden="true" style={{ verticalAlign: "-2px" }} /> Decisions on record</h4>
            <ul className="cx-small" style={{ paddingLeft: "1.2em" }}>
              {decisions.map((d, i) => <li key={`${d.at}-${i}`}>{istStamp(d.at)}: {d.reason || d.action}{d.seats ? ` (${d.seats} seats)` : ""}</li>)}
            </ul>
          </>
        ) : null}
      </section>
    </Modal>
  );
}

function ReadingCard({ rd }: { rd: ReadingRecord }) {
  const pct = rd.confidence === null ? null : Math.round(rd.confidence * 100);
  const seats = rd.intent === "COMING" ? (rd.extraSeats === null || rd.extraSeatsAmbiguous ? "unclear how many extra" : `${1 + rd.extraSeats} ${1 + rd.extraSeats === 1 ? "seat" : "seats"} (guest${rd.extraSeats ? ` plus ${rd.extraSeats}` : " alone"})`) : "no seats";
  return (
    <div className="cx-panel cx-panel--tight">
      <div className="cx-row cx-row--between">
        <strong>{INTENT_WORDS[rd.intent] ?? rd.intent}</strong>
        <Chip tone={rd.source === "gemini" ? "pending" : "brass"} icon={<Bot size={14} aria-hidden="true" />}>
          {rd.source === "gemini" ? `Read by Gemini${rd.model ? ` (${rd.model})` : ""}` : rd.source === "api" ? "Supplied by the API" : "Read by the rules list"}
        </Chip>
      </div>
      <dl className="cx-small" style={{ display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 14px", margin: "var(--s2) 0 0" }}>
        <dt className="cx-muted">Seats</dt><dd style={{ margin: 0 }}>{seats}</dd>
        <dt className="cx-muted">Dietary</dt><dd style={{ margin: 0 }}>{rd.dietary.length ? dietaryWords(rd.dietary) : "none stated"}</dd>
        <dt className="cx-muted">Confidence</dt>
        <dd style={{ margin: 0 }}>
          {pct === null ? "unknown" : (
            <span className="cx-row" style={{ gap: 8, flexWrap: "nowrap" }}>
              <span className="cx-meter" style={{ width: 120 }} role="img" aria-label={`${pct} percent confident`}><span style={{ width: `${pct}%` }} /></span>
              <span>{pct}%{pct < 60 ? " (below 60%, treated as unclear)" : ""}</span>
            </span>
          )}
        </dd>
        {rd.afterClarification ? (<><dt className="cx-muted">Context</dt><dd style={{ margin: 0 }}>Answer to our clarifying question</dd></>) : null}
      </dl>
      {rd.rationale ? <p className="cx-small cx-muted" style={{ margin: "var(--s2) 0 0" }}>{rd.rationale}</p> : null}
    </div>
  );
}
