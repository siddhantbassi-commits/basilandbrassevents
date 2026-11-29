"use client";
import { Check, Crown, Hourglass, MailX, X as XIcon } from "lucide-react";
import type { GuestRow } from "@/lib/types";
import { STATUS, initials } from "./labels";

const ICON = { ATTENDING: Check, DECLINED: XIcon, WAITLISTED: Hourglass, NO_REPLY: MailX } as const;

/** Waitlisted parties wait in the wings, in queue order, so "why not me?" is visible. */
export function Wings({ rows, onWhy, register }: { rows: GuestRow[]; onWhy: (id: string) => void; register: (id: string, el: HTMLElement | null) => void }) {
  return (
    <aside className="stg-wings" aria-labelledby="stg-wings-h">
      <h3 id="stg-wings-h"><Hourglass size={16} aria-hidden="true" /> In the wings</h3>
      <p className="stg-wings-sub">Waitlisted, in queue order. A seat that frees up goes to the first party that fits.</p>
      {rows.length === 0 ? (
        <p className="stg-empty">Nobody is waiting. Everyone who said yes has a seat.</p>
      ) : (
        <ol className="stg-queue">
          {rows.map((r) => (
            <li key={r.guestId} ref={(el) => register(r.guestId, el)}>
              <button type="button" className="stg-wing" onClick={() => onWhy(r.guestId)} aria-label={`${r.name}, waitlisted number ${r.waitlistPosition ?? "?"}, party of ${r.requestedSeats}. Why this number`}>
                <span className="stg-wing-pos" aria-hidden="true">#{r.waitlistPosition ?? "?"}</span>
                <span className="stg-wing-badge" aria-hidden="true">{initials(r.name)}</span>
                <span className="stg-wing-body">
                  <strong>{r.name}{r.vip && <Crown size={12} aria-hidden="true" style={{ marginLeft: 4, color: "var(--brass-bright)" }} />}</strong>
                  <span>Party of {r.requestedSeats}{r.requestedSeats > 1 ? ` (guest + ${r.requestedSeats - 1})` : ""}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}

function Chip({ row, onWhy }: { row: GuestRow; onWhy: (id: string) => void }) {
  const st = STATUS[row.status];
  const Ic = ICON[row.status];
  return (
    <li>
      <button type="button" className="stg-tchip" style={{ borderColor: st.ring }} onClick={() => onWhy(row.guestId)} title={row.reason} aria-label={`${row.name}, ${st.word.toLowerCase()}. Why this number`}>
        <Ic size={13} strokeWidth={3} aria-hidden="true" style={{ color: st.text }} />
        <span className="stg-tchip-name">{row.name}</span>
        <span className="stg-tchip-word" style={{ color: st.text }}>{st.word}</span>
      </button>
    </li>
  );
}

/** Declined and no-reply guests are not on chairs; they wait here with their status in words. */
export function Tray({ rows, onWhy }: { rows: GuestRow[]; onWhy: (id: string) => void }) {
  const declined = rows.filter((r) => r.status === "DECLINED");
  const silent = rows.filter((r) => r.status === "NO_REPLY");
  return (
    <section className="stg-tray" aria-labelledby="stg-tray-h">
      <h3 id="stg-tray-h">Not attending / Silent</h3>
      {rows.length === 0 ? (
        <p className="stg-empty">Nobody yet: no declines, and everyone has replied.</p>
      ) : (
        <div className="stg-tray-cols">
          <div>
            <h4>Declined <span className="stg-count-pill">{declined.length}</span></h4>
            {declined.length === 0 ? <p className="stg-empty">None.</p> : <ul className="stg-tlist">{declined.map((r) => <Chip key={r.guestId} row={r} onWhy={onWhy} />)}</ul>}
          </div>
          <div>
            <h4>No reply <span className="stg-count-pill">{silent.length}</span></h4>
            {silent.length === 0 ? <p className="stg-empty">None.</p> : <ul className="stg-tlist">{silent.map((r) => <Chip key={r.guestId} row={r} onWhy={onWhy} />)}</ul>}
          </div>
        </div>
      )}
    </section>
  );
}
