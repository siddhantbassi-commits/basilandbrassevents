"use client";
import "./share.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { Armchair, Check, Crown, Hourglass, Maximize2, Minimize2, Moon, Sun, WifiOff } from "lucide-react";
import type { ShareView } from "@/lib/share/types";
import { agoWords, formatCountdown, istStamp, spokenCountdown } from "@/lib/share/format";
import { useTheme } from "@/components/shell/ThemeToggle";
import ShareRoom from "./ShareRoom";

type State =
  | { kind: "loading" }
  | { kind: "ok"; view: ShareView; at: number }
  | { kind: "invalid" }
  | { kind: "cancelled"; name: string };

const POLL_MS = 5000;
const STATUS_WORD = { ATTENDING: "Attending", DECLINED: "Declined", WAITLISTED: "Waitlisted", NO_REPLY: "No reply yet" } as const;

export default function ShareClient({ token }: { token: string }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [problem, setProblem] = useState<null | "offline" | "error">(null);
  const [clock, setClock] = useState(() => Date.now());
  const [fs, setFs] = useState(false);
  // Read after hydration so the server and the first client render agree.
  const [canFs, setCanFs] = useState(true);
  const [theme, setTheme] = useTheme();
  const root = useRef<HTMLDivElement>(null);
  const inflight = useRef(false);

  const load = useCallback(async () => {
    if (inflight.current) return;
    inflight.current = true;
    try {
      const res = await fetch(`/api/view/${encodeURIComponent(token)}`, { cache: "no-store", referrerPolicy: "no-referrer" });
      if (res.status === 404) { setState({ kind: "invalid" }); return; }
      let body: Record<string, unknown> = {};
      try { body = (await res.json()) as Record<string, unknown>; } catch { /* not JSON */ }
      if (res.status === 410) { setState({ kind: "cancelled", name: typeof body.eventName === "string" ? body.eventName : "" }); return; }
      if (!res.ok || body.ok !== true) { setProblem("error"); return; }
      setState({ kind: "ok", view: body as unknown as ShareView, at: Date.now() });
      setProblem(null);
    } catch {
      setProblem("offline");
    } finally {
      inflight.current = false;
    }
  }, [token]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const poll = setInterval(() => { if (document.visibilityState === "visible") void load(); }, POLL_MS);
    const tickClock = setInterval(() => setClock(Date.now()), 1000);
    const vis = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(poll); clearInterval(tickClock); document.removeEventListener("visibilitychange", vis); };
  }, [load]);
  useEffect(() => {
    setCanFs(document.fullscreenEnabled === true);
    const on = () => setFs(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  const toggleFs = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await (root.current ?? document.documentElement).requestFullscreen();
    } catch { /* refused by the browser: the button stays as it was */ }
  };

  const toolbar = (
    <div className="sv-tools">
      <button type="button" className="sv-btn" onClick={() => void toggleFs()} disabled={!canFs} aria-pressed={fs} title={canFs ? undefined : "Fullscreen is not available in this browser"}>
        {fs ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />} {fs ? "Exit fullscreen" : "Fullscreen"}
      </button>
      <button type="button" className="sv-btn" onClick={() => setTheme(theme === "light" ? "dark" : "light")} aria-pressed={theme === "light"} suppressHydrationWarning>
        {theme === "light" ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />} <span suppressHydrationWarning>{theme === "light" ? "Lights up" : "Lights down"}</span>
      </button>
    </div>
  );

  let body: React.ReactNode;
  if (state.kind === "loading") {
    body = <div className="sv-state" role="status" aria-busy="true"><div className="sv-skel" /><p>Opening the room</p></div>;
  } else if (state.kind === "invalid") {
    body = (
      <div className="sv-state" role="alert">
        <h1>This link is not valid</h1>
        <p>It may have been copied incompletely. Please ask the person who shared it for a fresh link.</p>
      </div>
    );
  } else if (state.kind === "cancelled") {
    body = (
      <div className="sv-state" role="status">
        <h1>{state.name || "This event"} was cancelled</h1>
        <p>There is nothing more to follow here.</p>
      </div>
    );
  } else {
    body = <Live view={state.view} at={state.at} clock={clock} problem={problem} />;
  }

  return (
    <div className="sv-root" ref={root}>
      <div className="sv-top">
        <p className="sv-brand">Basil &amp; Brass Events</p>
        {toolbar}
      </div>
      {state.kind === "ok" && problem ? (
        <p className="sv-banner" role="status"><WifiOff size={16} aria-hidden="true" /> {problem === "offline" ? "You appear to be offline." : "We could not refresh just now."} Showing the last update from {agoWords(clock - state.at)}. Trying again.</p>
      ) : null}
      {body}
    </div>
  );
}

function Live({ view, at, clock }: { view: ShareView; at: number; clock: number; problem: null | "offline" | "error" }) {
  const closed = view.phase === "CLOSED";
  const closing = view.phase === "CLOSING";
  const remaining = closed ? 0 : Math.max(0, view.secondsRemaining - (clock - at) / 1000);
  const seated = view.guests.filter((g) => g.status === "ATTENDING");
  const waiting = view.guests.filter((g) => g.status === "WAITLISTED");
  const declined = view.guests.filter((g) => g.status === "DECLINED").length;
  const silent = view.guests.filter((g) => g.status === "NO_REPLY").length;
  const pct = view.capacity > 0 ? Math.min(100, Math.round((view.totalHeadcount / view.capacity) * 100)) : 0;
  const range = view.phase === "OPEN" && view.projectedMax > view.projectedMin ? `Likely between ${view.projectedMin} and ${view.projectedMax}` : null;

  return (
    <div className="sv-live" data-phase={view.phase}>
      <header className="sv-hero">
        <h1 className="sv-title">{view.eventName}</h1>
        <p className="sv-sub">{view.eventId ? `${view.eventId} · ` : ""}{closed ? "The list is closed" : closing ? "Closing now" : "Replies are coming in"}</p>
      </header>

      <section className="sv-stats" aria-label="Headcount">
        <div className="sv-stat">
          <span className="sv-label">{closed ? "Final headcount" : "Headcount so far"}</span>
          <span className="sv-big" data-testid="sv-headcount">{view.totalHeadcount}<span className="sv-of"> / {view.capacity}</span></span>
          <span className="sv-meter" role="img" aria-label={`${view.totalHeadcount} of ${view.capacity} seats taken`}><span style={{ width: `${pct}%` }} /></span>
          <span className="sv-muted">{view.seatsFree} {view.seatsFree === 1 ? "seat" : "seats"} free{range ? `. ${range}.` : ""}</span>
        </div>
        <div className="sv-stat">
          <span className="sv-label">{closed ? "Window closed" : "Window closes in"}</span>
          {closed ? (
            <span className="sv-big sv-calm"><Check size={28} aria-hidden="true" /> Done</span>
          ) : (
            <span className="sv-big" role="timer" aria-label={`Closes in ${spokenCountdown(remaining)}`} data-testid="sv-countdown">{closing || remaining <= 0 ? "Closing…" : formatCountdown(remaining)}</span>
          )}
          <span className="sv-muted">{closed ? (view.closedAt ? `Closed ${istStamp(view.closedAt)}` : "") : `Closes ${istStamp(view.closesAt)}`}</span>
        </div>
      </section>

      {closed ? (
        <p className="sv-closing-note" role="status">
          The final headcount is <strong>{view.totalHeadcount}</strong>. {waiting.length > 0 ? `${waiting.length} ${waiting.length === 1 ? "party is" : "parties are"} on the waitlist.` : "Everyone who said yes has a seat."}
        </p>
      ) : null}

      <div className="sv-stage">
        <ShareRoom view={view} />
        <aside className="sv-wings" aria-labelledby="sv-wings-h">
          <h2 id="sv-wings-h"><Hourglass size={16} aria-hidden="true" /> In the wings</h2>
          {waiting.length === 0 ? <p className="sv-muted">Nobody is waiting.</p> : (
            <ol className="sv-queue">
              {waiting.map((g) => (
                <li key={g.id}><span className="sv-pos">#{g.waitlistPosition ?? "?"}</span> <strong>{g.name}</strong>{g.vip ? <Crown size={12} aria-label="VIP" /> : null} <span className="sv-muted">party of {g.partySize ?? 1}</span></li>
              ))}
            </ol>
          )}
          <p className="sv-muted sv-tally">{declined} declined · {silent} yet to reply</p>
        </aside>
      </div>

      <details className="sv-list">
        <summary>Guest list ({seated.length} seated)</summary>
        <table>
          <caption className="sr-only">Guests, by name and status</caption>
          <thead><tr><th scope="col">Guest</th><th scope="col">Status</th><th scope="col">Seats</th></tr></thead>
          <tbody>
            {view.guests.map((g) => (
              <tr key={g.id}><th scope="row">{g.name}{g.vip ? " (VIP)" : ""}</th><td>{STATUS_WORD[g.status]}{g.waitlistPosition ? ` #${g.waitlistPosition}` : ""}</td><td>{g.seats || ""}</td></tr>
            ))}
          </tbody>
        </table>
      </details>

      <ul className="sv-legend" aria-label="Key">
        <li><Armchair size={14} aria-hidden="true" /> Empty seat</li>
        <li><Check size={14} aria-hidden="true" /> Attending</li>
        <li>+1 Guest of</li>
        <li><Crown size={14} aria-hidden="true" /> VIP</li>
      </ul>
      <p className="sv-updated" role="status" aria-live="off">Last updated <span data-testid="sv-updated">{agoWords(clock - at)}</span>. Updates every few seconds. First names and seat status only.</p>
    </div>
  );
}
