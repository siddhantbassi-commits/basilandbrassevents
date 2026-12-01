"use client";
import "./console.css";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Bot, Mailbox, RefreshCw, Send } from "lucide-react";
import type { MessageKind, MessageRecord, RunView } from "@/lib/types";
import { fetchMessages, sendReply } from "@/lib/client/api";
import { MailItem } from "./mailbits";
import { Chip, Notice, useAnnouncer, useInterval } from "./ui";
import Segmented from "@/components/motion/Segmented";
import { SkeletonRows } from "@/components/motion/Skeleton";
import { useFreshIds } from "@/components/motion/useFresh";
import { useMailFlight } from "@/components/diagrams/MailFlight";
import { fetchReadings, INTENT_WORDS, type ReadingRecord } from "./readings";
import { KIND_LABEL, istStamp, safeName, sortMessagesByTime, toRunTime } from "./fmt";
import { dietaryWords } from "./tablePlan";

type Box = "ALL" | "OUT" | "IN" | "ODD";

export function isOddMessage(m: MessageRecord): boolean {
  return m.status === "ignored" || (m.direction === "IN" && !m.guestId) || m.kind === "BOUNCE" || m.status === "failed";
}

export function filterMessages(list: MessageRecord[], f: { box: Box; kind: string; q: string }): MessageRecord[] {
  const q = f.q.trim().toLowerCase();
  return list.filter((m) => {
    if (f.box === "OUT" && m.direction !== "OUT") return false;
    if (f.box === "IN" && m.direction !== "IN") return false;
    if (f.box === "ODD" && !isOddMessage(m)) return false;
    if (f.kind !== "ALL" && m.kind !== f.kind) return false;
    if (q && !`${m.subject} ${m.body} ${m.to} ${m.from} ${m.guestId ?? ""}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

const EXAMPLES = [
  "Yes, count me in. I'll bring my wife and we are both vegetarian.",
  "Sorry, I can't make it this time.",
  "Maybe, depends on my flight. Will let you know.",
  "Please stop emailing me about this.",
  "haan bhai, aa raha hoon, ek dost ke saath. Jain khana please.",
];

export default function MailRoom({ view, runId, onChanged }: { view: RunView; runId: string; onChanged?: () => void }) {
  const uid = useId();
  const [msgs, setMsgs] = useState<MessageRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [box, setBox] = useState<Box>("ALL");
  const [kind, setKind] = useState("ALL");
  const [q, setQ] = useState("");
  const [guestId, setGuestId] = useState("");
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [lastRead, setLastRead] = useState<{ guest: string; intent: string; matched: boolean; reason?: string; reading: ReadingRecord | null } | null>(null);
  const { announce, region } = useAnnouncer();
  const { fly, layer } = useMailFlight();
  const sendBtn = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const r = await fetchMessages(runId, { html: true });
    if (r.ok) { setMsgs(r.messages); setError(null); } else setError(r.message);
  }, [runId]);
  useEffect(() => { void load(); }, [load, view.counts.emailsSent, view.counts.repliesReceived, view.run.phase]);
  useInterval(() => void load(), 6000);

  const rows = view.outcome.rows;
  const nameOf = useMemo(() => new Map(rows.map((r) => [r.guestId, r.name])), [rows]);
  useEffect(() => { if (!guestId && rows[0]) setGuestId(rows[0].guestId); }, [rows, guestId]);

  const ordered = useMemo(() => sortMessagesByTime(msgs ?? []).reverse(), [msgs]);
  const shown = useMemo(() => filterMessages(ordered, { box, kind, q }), [ordered, box, kind, q]);
  const ids = useMemo(() => (msgs ? msgs.map((m) => m.id) : null), [msgs]);
  const fresh = useFreshIds(ids);
  const kinds = useMemo(() => [...new Set((msgs ?? []).map((m) => m.kind))] as MessageKind[], [msgs]);
  const counts = useMemo(() => ({
    out: (msgs ?? []).filter((m) => m.direction === "OUT").length,
    in: (msgs ?? []).filter((m) => m.direction === "IN").length,
    odd: (msgs ?? []).filter(isOddMessage).length,
  }), [msgs]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guestId || !text.trim() || sending) return;
    setSending(true);
    const r = await sendReply(runId, { guestId, body: text.trim() });
    setSending(false);
    if (!r.ok) { announce("error", r.status === 429 ? "Too many replies in a short time. Wait a moment and try again." : r.message); return; }
    const matched = r.matched !== false;
    const intent = typeof r.intent === "string" ? r.intent : "";
    announce("ok", matched ? `Reply from ${safeName(nameOf.get(guestId) ?? guestId)} delivered.` : `Reply stored but not counted (${String(r.reason ?? "unmatched").toLowerCase().replace(/_/g, " ")}).`);
    setText("");
    fly(sendBtn.current, listRef.current);
    onChanged?.();
    await load();
    let reading: ReadingRecord | null = null;
    if (matched && intent && intent !== "LATE") {
      for (let i = 0; i < 3 && !reading; i++) {
        const d = await fetchReadings(runId);
        reading = d?.readings.filter((x) => x.guestId === guestId).sort((a, b) => b.at - a.at)[0] ?? null;
        if (!reading) await new Promise((res) => setTimeout(res, 500));
      }
    }
    setLastRead({ guest: guestId, intent, matched, reason: typeof r.reason === "string" ? r.reason : undefined, reading });
  };

  const closed = view.run.phase !== "OPEN";

  return (
    <div id="mail-room" className="cx-mailgrid">
      <section aria-labelledby={`${uid}-mail`} style={{ minWidth: 0 }}>
        <h3 id={`${uid}-mail`}><Mailbox size={22} aria-hidden="true" style={{ verticalAlign: "-4px" }} /> Every email, word for word</h3>
        {view.run.mailMode === "sandbox" ? <Notice tone="info"><p>Sandbox run: nothing here left the building. This room is the only place this mail lands.</p></Notice> : null}
        <div className="cx-row" style={{ margin: "var(--s3) 0" }}>
          <Segmented<Box>
            label="Which mail"
            value={box}
            onChange={setBox}
            options={[
              { value: "ALL", label: `All (${(msgs ?? []).length})` },
              { value: "OUT", label: `Outbox (${counts.out})` },
              { value: "IN", label: `Inbox (${counts.in})` },
              { value: "ODD", label: `Unmatched or ignored (${counts.odd})` },
            ]}
          />
          <button type="button" className="cx-btn cx-btn--link" onClick={() => void load()}><RefreshCw size={14} aria-hidden="true" /> Refresh</button>
        </div>
        <div className="cx-toolbar">
          <div className="cx-field cx-field--grow">
            <label htmlFor={`${uid}-q`}>Search mail</label>
            <input id={`${uid}-q`} className="cx-input" type="search" placeholder="Subject, text or address" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="cx-field">
            <label htmlFor={`${uid}-k`}>Kind</label>
            <select id={`${uid}-k`} className="cx-select" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="ALL">All kinds</option>
              {kinds.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
          </div>
        </div>
        {msgs === null && !error ? <SkeletonRows n={4} label="Opening the mail room" /> : null}
        {error ? <Notice tone="error" role="alert">{error}</Notice> : null}
        <p className="cx-small cx-muted" role="status" aria-live="polite">{msgs ? `${shown.length} of ${msgs.length} messages, newest first.` : ""}</p>
        <div className="cx-mail" ref={listRef}>
          {shown.map((m, i) => (
            <MailItem key={m.id} index={i} fresh={fresh.has(m.id)} m={m} time={istStamp(toRunTime(view.run, m.at))} who={m.guestId ? safeName(nameOf.get(m.guestId) ?? m.guestId) : undefined} />
          ))}
        </div>
        {msgs && shown.length === 0 ? <div className="cx-empty cc-swap"><p>No mail matches.</p></div> : null}
      </section>

      <aside className="cx-panel cx-mailsim" aria-labelledby={`${uid}-sim`} style={{ minWidth: 0 }}>
        <h3 id={`${uid}-sim`}><Send size={20} aria-hidden="true" style={{ verticalAlign: "-3px" }} /> Reply as a guest</h3>
        <p className="cx-help" style={{ marginBottom: "var(--s3)" }}>
          A real simulator: your text goes to the same door a real emailed reply uses, and is read the same way. {closed ? "This event is no longer open, so a reply is stored and shown but never changes the count." : ""}
        </p>
        <form onSubmit={submit}>
          <div className="cx-field">
            <label htmlFor={`${uid}-g`}>Who is replying</label>
            <select id={`${uid}-g`} name="guest" className="cx-select" value={guestId} onChange={(e) => setGuestId(e.target.value)}>
              {rows.map((r) => <option key={r.guestId} value={r.guestId}>{r.guestId} · {safeName(r.name)}{r.vip ? " (VIP)" : ""}</option>)}
            </select>
          </div>
          <div className="cx-field">
            <label htmlFor={`${uid}-t`}>Their reply</label>
            <textarea id={`${uid}-t`} name="reply" className="cx-textarea" value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} placeholder="Yes, I'll be there with my husband. He is vegan." required />
          </div>
          <div className="cx-row" style={{ marginBottom: "var(--s3)" }}>
            {EXAMPLES.map((ex, i) => (
              <button key={i} type="button" className="cx-btn cx-btn--ghost cx-btn--sm" onClick={() => setText(ex)} title={ex}>Example {i + 1}</button>
            ))}
          </div>
          <button ref={sendBtn} type="submit" className="cx-btn cx-btn--gold" disabled={sending || !text.trim() || !guestId}>
            <Send size={18} aria-hidden="true" /> {sending ? "Sending..." : "Send reply"}
          </button>
        </form>
        <div style={{ marginTop: "var(--s3)" }}>{region}</div>
        {lastRead ? (
          <div className="cx-panel cx-panel--tight" style={{ marginTop: "var(--s3)", background: "var(--bg-sunken)" }} aria-live="polite">
            <p className="cx-label" style={{ margin: "0 0 var(--s2)" }}><Bot size={14} aria-hidden="true" style={{ verticalAlign: "-2px" }} /> How it was read</p>
            {lastRead.reading ? (
              <>
                <p style={{ margin: 0 }}><strong>{INTENT_WORDS[lastRead.reading.intent] ?? lastRead.reading.intent}</strong>
                  {lastRead.reading.intent === "COMING" ? `, ${lastRead.reading.extraSeats === null || lastRead.reading.extraSeatsAmbiguous ? "number of extras unclear" : `${1 + lastRead.reading.extraSeats} ${1 + lastRead.reading.extraSeats === 1 ? "seat" : "seats"}`}` : ""}
                  {lastRead.reading.dietary.length ? `, ${dietaryWords(lastRead.reading.dietary)}` : ""}.
                </p>
                <p className="cx-small cx-muted" style={{ margin: "var(--s2) 0 0" }}>
                  {lastRead.reading.source === "gemini" ? `Gemini${lastRead.reading.model ? ` (${lastRead.reading.model})` : ""}` : lastRead.reading.source === "api" ? "Supplied by the API" : "The rules list"}
                  {lastRead.reading.confidence !== null ? `, ${Math.round(lastRead.reading.confidence * 100)}% confident` : ""}. {lastRead.reading.rationale}
                </p>
              </>
            ) : lastRead.matched ? (
              <p style={{ margin: 0 }}>{lastRead.intent === "LATE" ? "Arrived after the window closed: stored, never counted." : lastRead.intent ? <>Read as <strong>{INTENT_WORDS[lastRead.intent] ?? lastRead.intent}</strong>. The detail is in the guest's Why this number panel.</> : "Stored. It will be read on the next pass."}</p>
            ) : (
              <p style={{ margin: 0 }}>Not counted: {String(lastRead.reason ?? "unmatched").toLowerCase().replace(/_/g, " ")}.</p>
            )}
          </div>
        ) : null}
      </aside>
    {layer}
    </div>
  );
}
