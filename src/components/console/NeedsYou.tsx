"use client";
import "./console.css";
import "./needs-you.css";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, BellRing, CalendarClock, Clock, Info, RefreshCw, TriangleAlert } from "lucide-react";
import type { AttentionItem, AttentionSeverity } from "@/lib/attention/rules";
import { fetchAttention } from "@/lib/client/api";
import { Notice, useInterval } from "./ui";
import Segmented from "@/components/motion/Segmented";
import { SkeletonGroup, Skeleton } from "@/components/motion/Skeleton";
import { istStamp, safeName } from "./fmt";

type SevFilter = "ALL" | AttentionSeverity;
const UNMATCHED = "__unmatched__";

export const SEVERITY_WORD: Record<AttentionSeverity, string> = { urgent: "Urgent", soon: "Soon", "heads-up": "Heads-up" };
const SEVERITY_ICON = { urgent: TriangleAlert, soon: Clock, "heads-up": Info } as const;

/** "3 things need you, 1 is urgent". Pure, so it can be tested. */
export function headline(total: number, urgent: number): string {
  if (total === 0) return "Nothing needs you";
  const things = `${total} ${total === 1 ? "thing needs" : "things need"} you`;
  if (urgent === 0) return things;
  return `${things}, ${urgent} ${urgent === 1 ? "is" : "are"} urgent`;
}

export function ago(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h ago`;
}

export function filterItems(items: AttentionItem[], sev: SevFilter, event: string): AttentionItem[] {
  return items.filter((i) => (sev === "ALL" || i.severity === sev) && (event === "ALL" || (event === UNMATCHED ? i.runId === null : i.runId === event)));
}

function Calm() {
  return (
    <svg viewBox="0 0 160 120" width="160" height="120" role="img" aria-label="An empty, tidy stage with one chair" className="ny-art">
      <ellipse cx="80" cy="104" rx="62" ry="9" fill="var(--bg-sunken)" stroke="var(--line)" />
      <path d="M52 44 Q80 30 108 44" fill="none" stroke="var(--brass)" strokeWidth="3" strokeLinecap="round" />
      <rect x="62" y="62" width="36" height="28" rx="8" fill="none" stroke="var(--brass-bright)" strokeWidth="3" />
      <path d="M62 62 Q80 48 98 62" fill="none" stroke="var(--brass-bright)" strokeWidth="3" strokeLinecap="round" />
      <path d="M66 90 V102 M94 90 V102" stroke="var(--brass-bright)" strokeWidth="3" strokeLinecap="round" />
      <circle cx="122" cy="34" r="12" fill="var(--attending-bg)" stroke="var(--attending)" strokeWidth="2.5" />
      <path d="M116 34 l4.5 4.5 L129 29" fill="none" stroke="var(--attending)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function NeedsYou() {
  const [items, setItems] = useState<AttentionItem[] | null>(null);
  const [counts, setCounts] = useState({ urgent: 0, soon: 0, headsUp: 0 });
  const [error, setError] = useState<string | null>(null);
  const [partial, setPartial] = useState(false);
  const [busy, setBusy] = useState(false);
  const [updated, setUpdated] = useState<number | null>(null);
  const [clock, setClock] = useState(() => Date.now());
  const [sev, setSev] = useState<SevFilter>("ALL");
  const [event, setEvent] = useState("ALL");

  const load = useCallback(async () => {
    setBusy(true);
    const r = await fetchAttention();
    setBusy(false);
    if (r.ok) {
      setItems(r.items);
      setCounts(r.counts);
      setPartial(r.partial === true);
      setError(null);
      setUpdated(Date.now());
    } else setError(r.message);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useInterval(() => void load(), 15000);
  useEffect(() => {
    const t = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const events = useMemo(() => {
    const m = new Map<string, string>();
    let loose = false;
    for (const i of items ?? []) {
      if (i.runId) m.set(i.runId, i.eventName ?? i.eventId ?? "Event");
      else loose = true;
    }
    return { list: [...m.entries()].sort((a, b) => a[1].localeCompare(b[1])), loose };
  }, [items]);
  // A filter that no longer matches anything (the event was sorted out) falls back to all, instead of showing a blank page.
  const eventValid = event === "ALL" || (event === UNMATCHED ? events.loose : events.list.some(([id]) => id === event));
  const eventNow = eventValid ? event : "ALL";
  const shown = useMemo(() => filterItems(items ?? [], sev, eventNow), [items, sev, eventNow]);

  const total = counts.urgent + counts.soon + counts.headsUp;
  const label = (c: number, word: string) => `${word} (${c})`;

  return (
    <div className="ny">
      <div className="ny-head">
        <div>
          <h2 className="ny-headline" aria-live="polite" id="ny-headline">{items === null && !error ? "Checking every event" : headline(total, counts.urgent)}</h2>
          <p className="cx-small cx-muted ny-updated" role="status" aria-live="off">
            {updated ? <>Updated <span data-testid="ny-updated">{ago(clock - updated)}</span>. Refreshes every 15 seconds.</> : "Not updated yet."}
          </p>
        </div>
        <button type="button" className="cx-btn cx-btn--ghost cx-btn--sm" onClick={() => void load()} disabled={busy} aria-label={busy ? "Refreshing" : "Refresh now"}>
          <RefreshCw size={16} aria-hidden="true" className={busy ? "cx-spin" : undefined} /> {busy ? "Refreshing" : "Refresh"}
        </button>
      </div>

      {items && items.length > 0 ? (
        <div className="ny-filters">
          <Segmented<SevFilter>
            label="Filter by how urgent"
            value={sev}
            onChange={setSev}
            options={[
              { value: "ALL", label: label(total, "All") },
              { value: "urgent", label: label(counts.urgent, "Urgent") },
              { value: "soon", label: label(counts.soon, "Soon") },
              { value: "heads-up", label: label(counts.headsUp, "Heads-up") },
            ]}
          />
          <div className="ny-eventsel">
            <label htmlFor="ny-event" className="cx-label">Event</label>
            <select id="ny-event" className="cx-select" value={eventNow} onChange={(e) => setEvent(e.target.value)}>
              <option value="ALL">All events</option>
              {events.list.map(([id, name]) => <option key={id} value={id}>{safeName(name)}</option>)}
              {events.loose ? <option value={UNMATCHED}>Unmatched mail</option> : null}
            </select>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="ny-error">
          <Notice tone="error" role="alert" title="Could not check what needs you">{error}</Notice>
          <button type="button" className="cx-btn cx-btn--gold cx-btn--sm" onClick={() => void load()} disabled={busy}><RefreshCw size={16} aria-hidden="true" /> Retry</button>
        </div>
      ) : null}
      {partial && !error ? <Notice tone="warn" title="This list may be incomplete">Some events took too long to read. Refresh in a moment for the full picture.</Notice> : null}

      {items === null && !error ? (
        <SkeletonGroup label="Loading what needs you" className="ny-list">
          {[0, 1, 2].map((i) => (
            <div key={i} className="ny-card ny-card--skel">
              <Skeleton w={96} h={24} r={999} />
              <Skeleton w={`${60 + i * 8}%`} h={22} />
              <Skeleton w="90%" h={14} />
              <Skeleton w={120} h={40} r={999} />
            </div>
          ))}
        </SkeletonGroup>
      ) : null}

      {items && items.length === 0 && !error ? (
        <div className="cx-empty ny-empty">
          <Calm />
          <h2>Nothing needs you</h2>
          <p className="cx-muted">Every event is on track.</p>
          <div className="cx-row" style={{ justifyContent: "center" }}>
            <Link href="/events" className="cx-btn cx-btn--ghost cx-btn--sm">See the season</Link>
          </div>
        </div>
      ) : null}

      {items && items.length > 0 && shown.length === 0 ? (
        <div className="cx-empty ny-empty" role="status">
          <p>Nothing matches these filters.</p>
          <button type="button" className="cx-btn cx-btn--ghost cx-btn--sm" onClick={() => { setSev("ALL"); setEvent("ALL"); }}>Show everything</button>
        </div>
      ) : null}

      {shown.length > 0 ? (
        <ul className="ny-list" aria-label="Things that need you, most urgent first">
          {shown.map((it) => {
            const Icon = SEVERITY_ICON[it.severity];
            return (
              <li key={it.id}>
                <article className={`ny-card ny-card--${it.severity === "heads-up" ? "heads" : it.severity}`} aria-labelledby={`ny-t-${it.id}`}>
                  <div className="ny-card__top">
                    <span className={`ny-badge ny-badge--${it.severity === "heads-up" ? "heads" : it.severity}`}><Icon size={14} aria-hidden="true" /> {SEVERITY_WORD[it.severity]}</span>
                    <span className="cx-small cx-muted ny-event">{it.eventName ? safeName(it.eventName) : "Unmatched mail"}{it.eventId ? <span className="cx-mono"> · {it.eventId}</span> : null}</span>
                  </div>
                  <h3 id={`ny-t-${it.id}`} className="ny-title">{safeName(it.title)}</h3>
                  <p className="ny-detail">{it.detail}</p>
                  <div className="ny-card__foot">
                    <Link href={it.href} className="cx-btn cx-btn--gold cx-btn--sm" aria-label={`Open: ${safeName(it.title)}`}>Open <ArrowRight size={16} aria-hidden="true" /></Link>
                    {it.dueAt !== undefined ? <span className="cx-small cx-muted"><CalendarClock size={14} aria-hidden="true" style={{ verticalAlign: "-2px" }} /> Window closes {istStamp(it.dueAt)}</span> : null}
                  </div>
                </article>
              </li>
            );
          })}
        </ul>
      ) : null}
      <p className="cx-small cx-muted ny-note"><BellRing size={14} aria-hidden="true" style={{ verticalAlign: "-2px" }} /> This page only reads. It sends no email and changes no seating.</p>
    </div>
  );
}
