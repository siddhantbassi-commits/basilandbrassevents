"use client";
import "./console.css";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import type { MessageRecord, RunSummary } from "@/lib/types";
import { fetchMessages, fetchRuns } from "@/lib/client/api";
import { MailItem } from "./mailbits";
import { Notice, Spinner, useInterval } from "./ui";
import { KIND_LABEL, istStamp, safeName } from "./fmt";
import { filterMessages } from "./MailRoom";

interface Tagged { m: MessageRecord; run: RunSummary }

export default function GlobalMail() {
  const [items, setItems] = useState<Tagged[] | null>(null);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [box, setBox] = useState<"ALL" | "OUT" | "IN" | "ODD">("ALL");
  const [kind, setKind] = useState("ALL");
  const [event, setEvent] = useState("ALL");
  const [q, setQ] = useState("");

  const load = useCallback(async () => {
    const r = await fetchRuns(12);
    if (!r.ok) { setError(r.message); return; }
    const list = [...r.events].sort((a, b) => b.startedAt - a.startedAt).slice(0, 8);
    setRuns(list);
    const all = await Promise.all(list.map(async (run) => {
      const m = await fetchMessages(run.runId);
      return m.ok ? m.messages.map((x) => ({ m: x, run })) : [];
    }));
    setItems(all.flat().sort((a, b) => b.m.at - a.m.at));
    setError(null);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useInterval(() => void load(), 15000);

  const shown = useMemo(() => {
    const scoped = (items ?? []).filter((t) => event === "ALL" || t.run.runId === event);
    const keep = new Set(filterMessages(scoped.map((t) => t.m), { box, kind, q }).map((m) => m.id));
    return scoped.filter((t) => keep.has(t.m.id)).slice(0, 150);
  }, [items, box, kind, q, event]);
  const kinds = useMemo(() => [...new Set((items ?? []).map((t) => t.m.kind))], [items]);

  return (
    <div>
      <div className="cx-row" role="group" aria-label="Which mail" style={{ marginBottom: "var(--s3)" }}>
        {([["ALL", "All"], ["OUT", "Outbox"], ["IN", "Inbox"], ["ODD", "Unmatched or ignored"]] as const).map(([b, label]) => (
          <button key={b} type="button" className={`cx-btn cx-btn--sm ${box === b ? "" : "cx-btn--ghost"}`} aria-pressed={box === b} onClick={() => setBox(b)}>{label}</button>
        ))}
        <button type="button" className="cx-btn cx-btn--link" onClick={() => void load()}><RefreshCw size={14} aria-hidden="true" /> Refresh</button>
      </div>
      <div className="cx-toolbar">
        <div className="cx-field cx-field--grow">
          <label htmlFor="gm-q">Search mail</label>
          <input id="gm-q" className="cx-input" type="search" placeholder="Subject, text or address" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="cx-field">
          <label htmlFor="gm-e">Event</label>
          <select id="gm-e" className="cx-select" value={event} onChange={(e) => setEvent(e.target.value)}>
            <option value="ALL">All recent events</option>
            {runs.map((r) => <option key={r.runId} value={r.runId}>{r.eventId} · {safeName(r.eventName)}</option>)}
          </select>
        </div>
        <div className="cx-field">
          <label htmlFor="gm-k">Kind</label>
          <select id="gm-k" className="cx-select" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="ALL">All kinds</option>
            {kinds.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </div>
      </div>
      {error ? <Notice tone="error" role="alert" title="The mail room could not be opened">{error}</Notice> : null}
      {items === null && !error ? <Spinner label="Opening the mail room" /> : null}
      {items ? <p className="cx-small cx-muted" role="status" aria-live="polite">{shown.length} messages from the {runs.length} most recent {runs.length === 1 ? "event" : "events"}, newest first. Each is shown exactly as it was written or received.</p> : null}
      <div className="cx-mail">
        {shown.map(({ m, run }) => (
          <div key={m.id}>
            <MailItem m={m} time={istStamp(run.startedAt && run.closesAt ? m.at : m.at)} runLabel={run.eventId} />
            <p className="cx-small" style={{ margin: "4px 0 0 var(--s2)" }}><Link href={`/events/${encodeURIComponent(run.runId)}`}>Open {safeName(run.eventName)} <ExternalLink size={12} aria-hidden="true" /></Link></p>
          </div>
        ))}
      </div>
      {items && shown.length === 0 ? (
        <div className="cx-empty">
          <h2>{items.length === 0 ? "No mail yet" : "Nothing matches"}</h2>
          <p className="cx-muted">{items.length === 0 ? "Upload a roster and the first invitations will appear here, word for word." : "Try clearing the search or the filters."}</p>
          {items.length === 0 ? <Link href="/green-room" className="cx-btn cx-btn--gold">Upload a roster</Link> : null}
        </div>
      ) : null}
    </div>
  );
}
