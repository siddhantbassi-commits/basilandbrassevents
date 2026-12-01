"use client";
import "./console.css";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import type { MessageRecord, RunSummary } from "@/lib/types";
import { fetchMessages, fetchRuns } from "@/lib/client/api";
import { MailItem, MailReader, MailRow } from "./mailbits";
import { useMinWidth } from "@/components/motion/hooks";
import { Notice, useInterval } from "./ui";
import Segmented from "@/components/motion/Segmented";
import { SkeletonRows } from "@/components/motion/Skeleton";
import { useFreshIds } from "@/components/motion/useFresh";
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
  const [pick, setPick] = useState<string | null>(null);
  const wide = useMinWidth(1100);

  const load = useCallback(async () => {
    const r = await fetchRuns(12);
    if (!r.ok) { setError(r.message); return; }
    const list = [...r.events].sort((a, b) => b.startedAt - a.startedAt).slice(0, 8);
    setRuns(list);
    const all = await Promise.all(list.map(async (run) => {
      const m = await fetchMessages(run.runId, { html: true });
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
  const ids = useMemo(() => (items ? items.map((t) => t.m.id) : null), [items]);
  const fresh = useFreshIds(ids);
  const kinds = useMemo(() => [...new Set((items ?? []).map((t) => t.m.kind))], [items]);
  const open = shown.find((t) => t.m.id === pick) ?? shown[0];

  return (
    <div>
      <div className="cx-row" style={{ marginBottom: "var(--s3)" }}>
        <Segmented<"ALL" | "OUT" | "IN" | "ODD">
          label="Which mail"
          value={box}
          onChange={setBox}
          options={[{ value: "ALL", label: "All" }, { value: "OUT", label: "Outbox" }, { value: "IN", label: "Inbox" }, { value: "ODD", label: "Unmatched or ignored" }]}
        />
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
      {items === null && !error ? <SkeletonRows n={5} label="Opening the mail room" /> : null}
      {items ? <p className="cx-small cx-muted" role="status" aria-live="polite">{shown.length} messages from the {runs.length} most recent {runs.length === 1 ? "event" : "events"}, newest first. Each is shown exactly as it was written or received.</p> : null}
      {wide && shown.length > 0 && open ? (
        <div className="cx-mailsplit">
          <div className="cx-maillist" role="group" aria-label="Messages, newest first">
            {shown.map(({ m, run }) => (
              <MailRow key={m.id} fresh={fresh.has(m.id)} m={m} time={istStamp(m.at)} runLabel={run.eventId} selected={m.id === open.m.id} onSelect={() => setPick(m.id)} />
            ))}
          </div>
          <MailReader m={open.m} time={istStamp(open.m.at)} runLabel={open.run.eventId}>
            <p className="cx-small" style={{ margin: 0 }}><Link href={`/events/${encodeURIComponent(open.run.runId)}`}>Open {safeName(open.run.eventName)} <ExternalLink size={12} aria-hidden="true" /></Link></p>
          </MailReader>
        </div>
      ) : (
        <div className="cx-mail">
          {shown.map(({ m, run }, i) => (
            <div key={m.id}>
              <MailItem index={i} fresh={fresh.has(m.id)} m={m} time={istStamp(m.at)} runLabel={run.eventId} />
              <p className="cx-small" style={{ margin: "4px 0 0 var(--s2)" }}><Link href={`/events/${encodeURIComponent(run.runId)}`}>Open {safeName(run.eventName)} <ExternalLink size={12} aria-hidden="true" /></Link></p>
            </div>
          ))}
        </div>
      )}
      {items && shown.length === 0 ? (
        <div className="cx-empty cc-swap">
          <h2>{items.length === 0 ? "No mail yet" : "Nothing matches"}</h2>
          <p className="cx-muted">{items.length === 0 ? "Upload a roster and the first invitations will appear here, word for word." : "Try clearing the search or the filters."}</p>
          {items.length === 0 ? <Link href="/green-room" className="cx-btn cx-btn--gold">Upload a roster</Link> : null}
        </div>
      ) : null}
    </div>
  );
}
