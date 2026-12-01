"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Ban, CalendarDays, Check, MapPin, Shirt, ChevronRight, Copy, Crown, FlaskConical, Lock, Mail, Radio, Timer, TriangleAlert } from "lucide-react";
import { m } from "motion/react";
import type { RunPhase, RunView } from "@/lib/types";
import CountUp from "@/components/motion/CountUp";
import Spark from "@/components/motion/Spark";
import { useReducedMotionPref } from "@/components/motion/hooks";
import { useRunView } from "@/lib/client/useRunView";
import { formatIst } from "@/lib/engine/client";
import Stage from "@/components/stage/Stage";
import { useVirtualNow } from "@/components/stage/useVirtualNow";
import { formatCountdown } from "@/components/stage/time";
import GuestsTable from "@/components/console/GuestsTable";
import CheckIn from "@/components/console/CheckIn";
import MailRoom from "@/components/console/MailRoom";
import RunOfShow from "@/components/console/RunOfShow";
import CatererBrief from "@/components/console/CatererBrief";
import WhatIf from "@/components/console/WhatIf";
import HostControls from "@/components/console/HostControls";
import Glance from "./Glance";
import styles from "./event.module.css";

const TABS = [
  { id: "stage", label: "Stage" },
  { id: "check-in", label: "Check-in" },
  { id: "guests", label: "Guests" },
  { id: "mail", label: "Mail room" },
  { id: "run-of-show", label: "Run of show" },
  { id: "caterer", label: "Caterer brief" },
  { id: "what-if", label: "What-if" },
] as const;
type TabId = (typeof TABS)[number]["id"];

const PHASE: Record<RunPhase, { word: string; icon: React.ReactNode; cls: string }> = {
  OPEN: { word: "Open", icon: <Radio size={14} aria-hidden="true" />, cls: styles.open },
  CLOSING: { word: "Closing", icon: <Timer size={14} aria-hidden="true" />, cls: styles.closing },
  CLOSED: { word: "Closed", icon: <Lock size={14} aria-hidden="true" />, cls: styles.closed },
  CANCELLED: { word: "Cancelled", icon: <Ban size={14} aria-hidden="true" />, cls: styles.cancelled },
};

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [state, setState] = useState<"idle" | "ok" | "fail">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <>
      <button
        type="button"
        className="cc-btn cc-btn--sm"
        onClick={async () => {
          setState((await copyText(text)) ? "ok" : "fail");
          clearTimeout(timer.current);
          timer.current = setTimeout(() => setState("idle"), 2200);
        }}
      >
        {state === "ok" ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />} {state === "ok" ? "Copied" : state === "fail" ? "Copy failed, select the text" : label}
      </button>
      <span className="sr-only" role="status">{state === "ok" ? "Copied to the clipboard" : state === "fail" ? "Could not copy" : ""}</span>
    </>
  );
}

function FinalBanner({ view }: { view: RunView }) {
  const fin = view.final;
  const email = fin?.finalEmail;
  return (
    <section className={styles.final} aria-labelledby="final-h" data-testid="final-banner">
      <span className={styles.finale} aria-hidden="true"><Spark burst={1} count={18} radius={90} seed={11} /></span>
      <div className={styles.finalHead}>
        <div>
          <p className="cc-eyebrow">The curtain call</p>
          <h2 id="final-h">Final headcount: <span className={styles.finalNum}><CountUp value={view.outcome.totalHeadcount} duration={1300} /></span> <span className={styles.finalOf}>of {view.run.capacity} seats</span></h2>
          <p className={styles.muted}>Window closed {formatIst(view.run.closedAt ?? view.run.closesAt)}. This is the one email the host received, exactly as sent. It never goes to the caterer: that is yours to send.</p>
        </div>
        {email && (
          <div className={styles.finalActions}>
            <CopyButton text={`Subject: ${email.subject}\n\n${email.body}`} label="Copy email" />
            <CopyButton text={email.body} label="Copy body only" />
          </div>
        )}
      </div>
      {email ? (
        <>
          <p className={styles.subject}><span>Subject</span> <code>{email.subject}</code></p>
          <pre className={styles.mono} tabIndex={0} aria-label="Final headcount email body">{email.body}</pre>
        </>
      ) : (
        <p className={styles.muted}>The final email text is not available on this view. Open the Mail room tab to read it.</p>
      )}
    </section>
  );
}

function Escalations({ view }: { view: RunView }) {
  const closed = view.run.phase === "CLOSED";
  const silent = view.outcome.rows.filter((r) => r.silentVip);
  if (closed) {
    const esc = view.final?.escalations ?? [];
    if (esc.length === 0) return null;
    return (
      <section className={styles.notice} data-tone="warn" aria-labelledby="esc-h">
        <h2 id="esc-h"><Crown size={18} aria-hidden="true" /> {esc.length} silent {esc.length === 1 ? "VIP was" : "VIPs were"} not counted</h2>
        <ul>
          {esc.map((e) => {
            const row = view.outcome.rows.find((r) => r.guestId === e.guestId);
            return (
              <li key={e.guestId}>
                <strong>{row?.name ?? e.guestId}</strong> never replied. You were told straight away: <code>{e.subject}</code>
                <details>
                  <summary>Read the escalation email</summary>
                  <pre className={styles.mono}>{e.body}</pre>
                </details>
              </li>
            );
          })}
        </ul>
      </section>
    );
  }
  if (view.run.phase !== "OPEN" || silent.length === 0) return null;
  return (
    <section className={styles.notice} data-tone="warn" role="status" aria-labelledby="esc-h">
      <h2 id="esc-h"><Crown size={18} aria-hidden="true" /> {silent.length} VIP{silent.length === 1 ? " has" : "s have"} not replied</h2>
      <p>
        {silent.map((r) => r.name).join(", ")}: their seat is held but not counted. If they are still silent when the window closes you get a separate ESCALATION email for each. You can also count them in by hand under Host controls.
      </p>
    </section>
  );
}

function Header({ view }: { view: RunView }) {
  const { run, outcome } = view;
  const now = useVirtualNow(view);
  const phase = PHASE[run.phase];
  const open = run.phase === "OPEN" || run.phase === "CLOSING";
  const remaining = run.closesAt - now;
  return (
    <header className={styles.head}>
      <nav aria-label="Breadcrumb" className={styles.crumbs}>
        <Link href="/events">Season</Link>
        <ChevronRight size={14} aria-hidden="true" />
        <span aria-current="page">{run.eventId}</span>
      </nav>
      <div className={styles.badges}>
        <span className={styles.idBadge} title="Event id">{run.eventId}</span>
        <span className={`${styles.badge} ${phase.cls}`} data-testid="phase-badge">{phase.icon} {phase.word}</span>
        <span className={`${styles.badge} ${run.mailMode === "live" ? styles.live : styles.sandbox}`} data-testid="mail-mode">
          {run.mailMode === "live" ? <Mail size={14} aria-hidden="true" /> : <FlaskConical size={14} aria-hidden="true" />}
          {run.mailMode === "live" ? "Live mail" : "Sandbox"}
        </span>
        {run.clockSpeed > 1 && <span className={`${styles.badge} ${styles.sandbox}`}><Timer size={14} aria-hidden="true" /> Demo clock ×{run.clockSpeed}</span>}
      </div>
      <h1 className={styles.h1}>{run.eventName}</h1>
      <div className={styles.facts}>
        <span>{open ? <>Closes <strong>{formatIst(run.closesAt)}</strong>{remaining > 0 ? <> · in <strong className={styles.tnum}>{formatCountdown(remaining)}</strong></> : " · closing now"}</> : run.phase === "CLOSED" ? <>Closed <strong>{formatIst(run.closedAt ?? run.closesAt)}</strong></> : "This run was cancelled"}</span>
        <span>{outcome.capacity} seats · {view.counts.guests} guests</span>
        {open && (
          <span className={styles.range} data-testid="projected-range" title="Confirmed so far, and the most it could be if every undecided guest said yes">
            Headcount so far <strong>{outcome.totalHeadcount}</strong>, could end between <strong>{outcome.projectedMin}</strong> and <strong>{outcome.projectedMax}</strong>
          </span>
        )}
      </div>
      {run.details && (run.details.startMs || run.details.venueName || run.details.venueAddress || run.details.dressCode) ? (
        <ul className={styles.when} aria-label="When and where">
          {run.details.startMs ? <li><CalendarDays size={15} aria-hidden="true" /> {run.details.dateOnly ? new Date(run.details.startMs).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long", year: "numeric" }) : formatIst(run.details.startMs)}</li> : null}
          {run.details.venueName || run.details.venueAddress ? <li><MapPin size={15} aria-hidden="true" /> {[run.details.venueName, run.details.venueAddress].filter(Boolean).join(", ")}</li> : null}
          {run.details.dressCode ? <li><Shirt size={15} aria-hidden="true" /> {run.details.dressCode}</li> : null}
        </ul>
      ) : null}
    </header>
  );
}

export default function EventClient({ runId, initial }: { runId: string; initial: RunView }) {
  const { view: live, error, refresh } = useRunView(runId, initial);
  const view = live ?? initial;
  const [tab, setTab] = useState<TabId>("stage");
  const [visited, setVisited] = useState<Set<TabId>>(new Set(["stage"]));
  const [controlsOpen, setControlsOpen] = useState(false);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const reduced = useReducedMotionPref();

  const select = useCallback((id: TabId, focus = false) => {
    setTab(id);
    setVisited((v) => (v.has(id) ? v : new Set(v).add(id)));
    try {
      history.replaceState(history.state, "", `#${id}`);
    } catch {
      /* ignore */
    }
    if (focus) tabRefs.current[id]?.focus();
  }, []);

  useEffect(() => {
    const read = () => {
      const t = TABS.find((x) => x.id === window.location.hash.slice(1));
      if (t) {
        setTab(t.id);
        setVisited((v) => (v.has(t.id) ? v : new Set(v).add(t.id)));
        // A door person opening #check-in on a phone should land on the check-in list, not on the long final-headcount banner above it.
        if (t.id === "check-in") requestAnimationFrame(() => document.getElementById("tab-check-in")?.parentElement?.scrollIntoView({ block: "start" }));
      }
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  const onTabKey = (e: React.KeyboardEvent, i: number) => {
    let n = -1;
    if (e.key === "ArrowRight") n = (i + 1) % TABS.length;
    else if (e.key === "ArrowLeft") n = (i - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") n = 0;
    else if (e.key === "End") n = TABS.length - 1;
    if (n >= 0) {
      e.preventDefault();
      select(TABS[n].id, true);
    }
  };

  const warnings = view.warnings;
  const closed = view.run.phase === "CLOSED";
  const panelProps = useMemo(() => ({ view, runId, onChanged: refresh }), [view, runId, refresh]);

  return (
    <div className={`cc-container ${styles.page}`}>
      <Header view={view} />

      {error && (
        <p className={styles.notice} data-tone="info" role="status">
          <TriangleAlert size={16} aria-hidden="true" /> Live updates are paused: {error} Showing the last view we had; it will retry on its own.
        </p>
      )}
      {view.run.phase === "CANCELLED" && (
        <p className={styles.notice} data-tone="warn" role="status"><Ban size={16} aria-hidden="true" /> This run was cancelled. No more emails will go to guests.</p>
      )}
      {closed && <FinalBanner view={view} />}
      <div className={styles.layout}>
        <div className={styles.rail}>
          <Escalations view={view} />
          {warnings.length > 0 && (
            <details className={styles.warnings}>
              <summary><AlertTriangle size={16} aria-hidden="true" /> {warnings.length} {warnings.length === 1 ? "warning" : "warnings"} from the roster</summary>
              <ul>
                {warnings.map((w, i) => (
                  <li key={`${w.code}-${i}`}>{w.row ? <span className={styles.where}>{w.sheet ?? "Row"} row {w.row}{w.column ? `, ${w.column}` : ""}</span> : null}{w.message}</li>
                ))}
              </ul>
            </details>
          )}
          <Glance view={view} />
          <aside className={styles.side} aria-labelledby="controls-h">
            <div className={styles.sideHead}>
              <h2 id="controls-h">Host controls</h2>
              <p className={styles.sideHint}>Close the window now, cancel the run, or count a silent VIP in by hand.</p>
              <button type="button" className="cc-btn cc-btn--sm" aria-expanded={controlsOpen} aria-controls="controls-body" onClick={() => setControlsOpen((o) => !o)}>
                {controlsOpen ? "Hide controls" : "Show controls"}
              </button>
            </div>
            <div id="controls-body" className={styles.sideBody} hidden={!controlsOpen}>
              <HostControls {...panelProps} />
            </div>
          </aside>
        </div>
        <div className={styles.main}>
          <div className={styles.tabs} role="tablist" aria-label="Event views">
            {TABS.map((t, i) => (
              <button
                key={t.id}
                ref={(el) => {
                  tabRefs.current[t.id] = el;
                }}
                role="tab"
                id={`tab-${t.id}`}
                aria-selected={tab === t.id}
                aria-controls={`panel-${t.id}`}
                tabIndex={tab === t.id ? 0 : -1}
                className={styles.tab}
                onClick={() => select(t.id)}
                onKeyDown={(e) => onTabKey(e, i)}
              >
                {tab === t.id ? <m.span layoutId="event-tab-ind" className={styles.tabInd} aria-hidden="true" transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 520, damping: 40, mass: 0.8 }} /> : null}
                <span className={styles.tabText}>{t.label}</span>
              </button>
            ))}
          </div>
          {TABS.map((t) => (
            <div key={t.id} role="tabpanel" id={`panel-${t.id}`} aria-labelledby={`tab-${t.id}`} hidden={tab !== t.id} tabIndex={0} className={styles.panel}>
              {visited.has(t.id) && (
                <>
                  {t.id === "stage" && <Stage view={view} onChanged={refresh} />}
                  {t.id === "check-in" && <CheckIn {...panelProps} />}
                  {t.id === "guests" && <GuestsTable {...panelProps} />}
                  {t.id === "mail" && <MailRoom {...panelProps} />}
                  {t.id === "run-of-show" && <RunOfShow {...panelProps} />}
                  {t.id === "caterer" && <CatererBrief {...panelProps} />}
                  {t.id === "what-if" && <WhatIf {...panelProps} />}
                </>
              )}
            </div>
          ))}
        </div>

      </div>
    </div>
  );
}
