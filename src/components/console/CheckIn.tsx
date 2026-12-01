"use client";
/**
 * EVENT-NIGHT CHECK-IN. After the RSVP window has closed the host (or a door person on a phone) taps guests off as they
 * arrive. It is phone-first: a large search box, one progress bar, one big row per seated party with a stepper and a
 * one-tap "All here". It only COUNTS people through the door: it never changes seating, the Final headcount or any limit,
 * and it never sends an email. Taps update the screen at once and roll back, with a spoken message, if the server says no.
 */
import "./console.css";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCheck, Crown, DoorOpen, Lock, Minus, PartyPopper, Plus, Search, X } from "lucide-react";
import type { GuestRow, RunView } from "@/lib/types";
import { checkInGuest } from "@/lib/client/api";
import { DietIcon } from "@/components/stage/DietIcon";
import { Notice, useAnnouncer } from "./ui";
import { istStamp, safeName } from "./fmt";

type Filter = "all" | "waiting" | "here";

const FILTERS: { id: Filter; label: string; hint: string }[] = [
  { id: "all", label: "Everyone", hint: "Every seated party" },
  { id: "waiting", label: "Not yet arrived", hint: "Parties with someone still to arrive" },
  { id: "here", label: "Arrived", hint: "Parties that are all here" },
];

const people = (n: number): string => `${n} ${n === 1 ? "person" : "people"}`;

// ---------------------------------------------------------------- one party

interface RowProps {
  row: GuestRow;
  arrived: number;
  onSet: (row: GuestRow, n: number) => void;
}

const PartyRow = memo(function PartyRow({ row, arrived, onSet }: RowProps) {
  const name = safeName(row.name);
  const done = arrived >= row.seats;
  return (
    <li className="cx-ci-row" data-state={done ? "done" : arrived > 0 ? "some" : "none"} data-testid={`checkin-row-${row.guestId}`}>
      <div className="cx-ci-who">
        <p className="cx-ci-name">
          <span>{name}</span>
          {row.vip && <span className="cx-ci-vip"><Crown size={14} aria-hidden="true" /> VIP</span>}
        </p>
        <p className="cx-ci-meta">
          <span className="cx-mono">{row.guestId}</span> · Party of {row.seats}
        </p>
        {row.dietary.length > 0 && (
          <ul className="cx-ci-diet" aria-label={`Dietary needs for ${name}`}>
            {row.dietary.map((d, i) => (
              <li key={d.label + i} className="cx-chip">
                <DietIcon label={d.label} size={14} />
                {d.label === "other" && d.note ? d.note : d.label}
                {d.count > 1 ? ` ×${d.count}` : ""}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="cx-ci-ctl" role="group" aria-label={`Arrived for ${name}`}>
        <span className="cx-ci-label" aria-hidden="true">Arrived:</span>
        <button type="button" className="cx-ci-step" disabled={arrived <= 0} onClick={() => onSet(row, arrived - 1)} aria-label={`One fewer arrived for ${name}`}>
          <Minus size={22} aria-hidden="true" />
        </button>
        <span className="cx-ci-count" aria-label={`${arrived} of ${row.seats} arrived`}>
          <strong>{arrived}</strong> of {row.seats}
        </span>
        <button type="button" className="cx-ci-step" disabled={arrived >= row.seats} onClick={() => onSet(row, arrived + 1)} aria-label={`One more arrived for ${name}`}>
          <Plus size={22} aria-hidden="true" />
        </button>
        <button type="button" className="cx-btn cx-btn--gold cx-ci-all" disabled={done} onClick={() => onSet(row, row.seats)} aria-label={`All here: ${name}'s whole party`}>
          <CheckCheck size={20} aria-hidden="true" /> All here
        </button>
      </div>
    </li>
  );
});

// ---------------------------------------------------------------- before the window closes

function NotYet({ view }: { view: RunView }) {
  const phase = view.run.phase;
  if (phase === "CANCELLED") {
    return (
      <Notice tone="warn" title="This event was cancelled">
        <p>There is no final headcount, so there is nobody to check in.</p>
      </Notice>
    );
  }
  return (
    <section className="cx-ci-wait" data-testid="checkin-wait" aria-labelledby="ci-wait-h">
      <Lock size={28} aria-hidden="true" />
      <div>
        <h3 id="ci-wait-h">Check-in opens when the RSVP window closes</h3>
        <p>
          {phase === "CLOSING"
            ? "The window is closing right now and the final headcount is being frozen. This tab unlocks in a moment."
            : `This event is still open: the window closes ${istStamp(view.run.closesAt)}, or sooner if you close it under Host controls.`}
        </p>
        <p className="cx-muted">
          Until then the seats are provisional, so there is nothing to tick off. Once the window has closed, this tab lists every seated party: search for a name or guest id, tap
          <strong> All here</strong> or step the count up and down, and the Stage lights up as people come in. Checking in only counts people through the door. It never sends an
          email and never changes the seating or the final headcount.
        </p>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- the door

function Door({ view, runId, onChanged }: { view: RunView; runId: string; onChanged?: () => void }) {
  const { announce, region } = useAnnouncer();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [local, setLocal] = useState<Record<string, number>>({});
  const [stay, setStay] = useState<Set<string>>(new Set());
  const [spoken, setSpoken] = useState("");

  const server = view.arrived ?? {};
  const serverRef = useRef(server);
  serverRef.current = server;
  const wanted = useRef<Record<string, number>>({});
  const confirmed = useRef<Record<string, number>>({});
  const running = useRef(new Set<string>());
  const settledAt = useRef<Record<string, number>>({});

  const parties = useMemo(() => view.outcome.rows.filter((r) => r.status === "ATTENDING" && r.seats > 0), [view.outcome.rows]);
  const shown = (id: string): number => local[id] ?? server[id] ?? 0;

  // A local (optimistic) number gives way to the server's once the server agrees, or a few seconds after its save finished.
  useEffect(() => {
    setLocal((l) => {
      let next: Record<string, number> | null = null;
      for (const [id, n] of Object.entries(l)) {
        if (running.current.has(id)) continue;
        const settled = settledAt.current[id];
        if ((server[id] ?? 0) === n || (settled !== undefined && Date.now() - settled > 6000)) {
          next ??= { ...l };
          delete next[id];
        }
      }
      return next ?? l;
    });
  }, [view, server]);

  const totalSeats = useMemo(() => parties.reduce((n, r) => n + r.seats, 0), [parties]);
  const totalArrived = parties.reduce((n, r) => n + Math.min(r.seats, shown(r.guestId)), 0);
  const partiesDone = parties.filter((r) => shown(r.guestId) >= r.seats).length;
  const pct = totalSeats > 0 ? Math.round((totalArrived / totalSeats) * 100) : 0;

  const pump = useCallback(
    async (row: GuestRow) => {
      const g = row.guestId;
      if (running.current.has(g)) return;
      running.current.add(g);
      try {
        // One save at a time per party, always the latest count wanted: quick taps collapse into one request.
        while (wanted.current[g] !== undefined && wanted.current[g] !== confirmed.current[g]) {
          const target = wanted.current[g];
          const r = await checkInGuest(runId, g, target);
          if (r.ok) {
            confirmed.current[g] = r.arrived;
            setSpoken(`${safeName(row.name)}: ${r.arrived} of ${row.seats} arrived. ${r.totalArrived} of ${r.totalExpected} people here.`);
          } else {
            const back = confirmed.current[g] ?? 0;
            wanted.current[g] = back;
            setLocal((l) => ({ ...l, [g]: back }));
            announce("error", `Could not save ${safeName(row.name)}: ${r.message} The count is back to ${back} of ${row.seats}.`);
            break;
          }
        }
      } finally {
        running.current.delete(g);
        delete wanted.current[g];
        delete confirmed.current[g];
        settledAt.current[g] = Date.now();
        onChanged?.();
      }
    },
    [runId, announce, onChanged],
  );

  const onSet = useCallback(
    (row: GuestRow, n: number) => {
      const g = row.guestId;
      const next = Math.max(0, Math.min(row.seats, n));
      if (confirmed.current[g] === undefined) confirmed.current[g] = serverRef.current[g] ?? 0;
      wanted.current[g] = next;
      delete settledAt.current[g];
      setLocal((l) => ({ ...l, [g]: next }));
      setStay((s) => (s.has(g) ? s : new Set(s).add(g)));
      void pump(row);
    },
    [pump],
  );

  const q = query.trim().toLowerCase();
  const visible = useMemo(
    () =>
      parties.filter((r) => {
        if (q && !r.name.toLowerCase().includes(q) && !r.guestId.toLowerCase().includes(q)) return false;
        if (filter === "all" || stay.has(r.guestId)) return true;
        const done = shown(r.guestId) >= r.seats;
        return filter === "here" ? done : !done;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [parties, q, filter, stay, local, server],
  );
  const counts = {
    all: parties.length,
    waiting: parties.length - partiesDone,
    here: partiesDone,
  };

  const changeFilter = (f: Filter) => {
    setFilter(f);
    setStay(new Set());
  };
  const changeQuery = (v: string) => {
    setQuery(v);
    setStay(new Set());
  };

  if (parties.length === 0) {
    return (
      <Notice tone="info" title="Nobody is seated, so there is nobody to check in">
        <p>The final headcount is 0. If guests were waitlisted they hold no seat, so they are not listed here.</p>
      </Notice>
    );
  }

  return (
    <div className="cx-ci" data-testid="checkin">
      <section className="cx-ci-progress" aria-labelledby="ci-prog-h">
        <div className="cx-ci-progress-head">
          <h3 id="ci-prog-h" className="cx-ci-bignum" data-testid="checkin-progress">{`${totalArrived} of ${totalSeats} people arrived`}</h3>
          <span className="cx-muted cx-small">{partiesDone} of {parties.length} {parties.length === 1 ? "party" : "parties"} complete · {pct}%</span>
        </div>
        <div className="cx-ci-bar" role="progressbar" aria-labelledby="ci-prog-h" aria-valuemin={0} aria-valuemax={totalSeats} aria-valuenow={totalArrived} aria-valuetext={`${totalArrived} of ${totalSeats} people arrived`}>
          <span style={{ width: `${pct}%` }} />
        </div>
        {totalArrived >= totalSeats && totalSeats > 0 && (
          <p className="cx-ci-all-in"><PartyPopper size={18} aria-hidden="true" /> Everyone is here. Enjoy the show.</p>
        )}
      </section>

      <div className="cx-ci-tools">
        <div className="cx-ci-search">
          <label htmlFor="ci-search" className="cx-ci-search-label">Find a guest at the door</label>
          <div className="cx-ci-search-box">
            <Search size={22} aria-hidden="true" />
            <input
              id="ci-search"
              type="text"
              inputMode="search"
              enterKeyHint="search"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder="Name or guest id, for example G007"
              value={query}
              onChange={(e) => changeQuery(e.target.value)}
            />
            {query !== "" && (
              <button type="button" className="cx-ci-clear" onClick={() => changeQuery("")} aria-label="Clear the search">
                <X size={20} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
        <div className="cx-ci-seg" role="group" aria-label="Show">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" aria-pressed={filter === f.id} title={f.hint} onClick={() => changeFilter(f.id)}>
              {f.label} <span className="cx-ci-seg-n">{counts[f.id]}</span>
            </button>
          ))}
        </div>
      </div>

      <p className="cx-ci-count-line" role="status" aria-live="polite">
        {visible.length === parties.length ? `Showing all ${parties.length} ${parties.length === 1 ? "party" : "parties"}` : `Showing ${visible.length} of ${parties.length} ${parties.length === 1 ? "party" : "parties"}`}
        {q ? ` matching “${query.trim()}”` : ""}
      </p>
      <p className="sr-only" role="status" aria-live="polite" data-testid="checkin-spoken">{spoken}</p>
      <div className="cx-ci-errors">{region}</div>

      {visible.length === 0 ? (
        <div className="cx-empty" data-testid="checkin-empty">
          <DoorOpen size={28} aria-hidden="true" />
          <h3>{q ? "Nobody matches that" : filter === "waiting" ? "Everyone is here" : "Nobody has arrived yet"}</h3>
          <p className="cx-muted">
            {q ? "Check the spelling, or try the guest id (it is on the Guests tab)." : filter === "waiting" ? "Every seated party is complete." : "Parties appear here as you tick them off."}
          </p>
        </div>
      ) : (
        <ul className="cx-ci-list" aria-label="Seated parties">
          {visible.map((r) => (
            <PartyRow key={r.guestId} row={r} arrived={Math.min(r.seats, shown(r.guestId))} onSet={onSet} />
          ))}
        </ul>
      )}
      <p className="cx-help">Counting {people(totalSeats)} in {parties.length} {parties.length === 1 ? "party" : "parties"}. Checking in only counts people through the door: no email is sent and the seating and final headcount never change.</p>
    </div>
  );
}

// ---------------------------------------------------------------- the tab

export default function CheckIn({ view, runId, onChanged }: { view: RunView; runId: string; onChanged?: () => void }) {
  return (
    <div className="cx-ci-wrap">
      <header className="cx-ci-head">
        <p className="cx-eyebrow">On the night</p>
        <h2 className="cx-ci-h2">Check-in</h2>
      </header>
      {view.run.phase === "CLOSED" ? <Door view={view} runId={runId} onChanged={onChanged} /> : <NotYet view={view} />}
    </div>
  );
}
