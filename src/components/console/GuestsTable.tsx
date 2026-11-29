"use client";
import "./console.css";
import { useId, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Crown, Search } from "lucide-react";
import type { GuestRow, GuestStatus, RunView } from "@/lib/types";
import { Chip, StatusChip } from "./ui";
import WhyThisNumber from "./WhyThisNumber";
import { dietaryWords } from "./tablePlan";
import { safeName } from "./fmt";

type SortKey = "name" | "status" | "seats" | "requested" | "vip" | "guestId";
const STATUS_ORDER: Record<GuestStatus, number> = { ATTENDING: 0, WAITLISTED: 1, NO_REPLY: 2, DECLINED: 3 };

export function sortRows(rows: GuestRow[], key: SortKey, dir: "asc" | "desc"): GuestRow[] {
  const sign = dir === "asc" ? 1 : -1;
  const cmp = (a: GuestRow, b: GuestRow): number => {
    switch (key) {
      case "name": return a.name.localeCompare(b.name);
      case "status": return STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
      case "seats": return a.seats - b.seats;
      case "requested": return a.requestedSeats - b.requestedSeats;
      case "vip": return Number(a.vip) - Number(b.vip);
      default: return a.guestId.localeCompare(b.guestId, undefined, { numeric: true });
    }
  };
  return [...rows].sort((a, b) => sign * cmp(a, b) || a.guestId.localeCompare(b.guestId, undefined, { numeric: true }));
}

export function filterRows(rows: GuestRow[], f: { q: string; status: string; vip: boolean; dietary: string }): GuestRow[] {
  const q = f.q.trim().toLowerCase();
  return rows.filter((r) => {
    if (q && !`${r.name} ${r.email} ${r.guestId}`.toLowerCase().includes(q)) return false;
    if (f.status !== "ALL" && r.status !== f.status) return false;
    if (f.vip && !r.vip) return false;
    if (f.dietary === "ANY" && r.dietary.length === 0) return false;
    if (f.dietary !== "ALL" && f.dietary !== "ANY" && !r.dietary.some((d) => d.label === f.dietary)) return false;
    return true;
  });
}

export default function GuestsTable({ view, runId, onChanged }: { view: RunView; runId: string; onChanged?: () => void }) {
  const uid = useId();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("ALL");
  const [vip, setVip] = useState(false);
  const [dietary, setDietary] = useState("ALL");
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "guestId", dir: "asc" });
  const [open, setOpen] = useState<string | null>(null);

  const rows = view.outcome.rows;
  const labels = useMemo(() => [...new Set(rows.flatMap((r) => r.dietary.map((d) => d.label)))].sort(), [rows]);
  const shown = useMemo(() => sortRows(filterRows(rows, { q, status, vip, dietary }), sort.key, sort.dir), [rows, q, status, vip, dietary, sort]);

  const th = (key: SortKey, label: string, num = false) => {
    const active = sort.key === key;
    const Icon = !active ? ArrowUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
    return (
      <th scope="col" className={num ? "num" : undefined} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
        <button type="button" className="cx-sortbtn" onClick={() => setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" }))}>
          {label} <Icon size={14} aria-hidden="true" />
        </button>
      </th>
    );
  };

  return (
    <div id="guests-table">
      <div className="cx-toolbar" role="search">
        <div className="cx-field cx-field--grow">
          <label htmlFor={`${uid}-q`}>Search guests</label>
          <div style={{ position: "relative" }}>
            <Search size={16} aria-hidden="true" style={{ position: "absolute", left: 12, top: 14, color: "var(--text-muted)" }} />
            <input id={`${uid}-q`} className="cx-input" style={{ paddingLeft: 36 }} type="search" placeholder="Name, email or guest id" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        <div className="cx-field">
          <label htmlFor={`${uid}-s`}>Status</label>
          <select id={`${uid}-s`} className="cx-select" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="ALL">All statuses</option>
            <option value="ATTENDING">Attending</option>
            <option value="WAITLISTED">Waitlisted</option>
            <option value="NO_REPLY">No reply</option>
            <option value="DECLINED">Declined</option>
          </select>
        </div>
        <div className="cx-field">
          <label htmlFor={`${uid}-d`}>Dietary</label>
          <select id={`${uid}-d`} className="cx-select" value={dietary} onChange={(e) => setDietary(e.target.value)}>
            <option value="ALL">Any (or none)</option>
            <option value="ANY">Has a dietary need</option>
            {labels.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </div>
        <label className="cx-check" style={{ flex: "0 0 auto" }}>
          <input type="checkbox" checked={vip} onChange={(e) => setVip(e.target.checked)} /> VIPs only
        </label>
      </div>
      <p className="cx-small cx-muted" role="status" aria-live="polite" style={{ margin: "0 0 var(--s2)" }}>
        Showing {shown.length} of {rows.length} guests. Select a name to see why they have the number they have.
      </p>
      <div className="cx-tablewrap">
        <table className="cx-table">
          <caption className="sr-only">Guests of {view.run.eventName}</caption>
          <thead>
            <tr>
              {th("guestId", "ID")}
              {th("name", "Guest")}
              {th("status", "Status")}
              {th("seats", "Seats", true)}
              {th("requested", "Asked", true)}
              <th scope="col">Dietary</th>
              <th scope="col">Why</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.guestId}>
                <td className="cx-mono">{r.guestId}</td>
                <td>
                  <button type="button" className="cx-rowbtn" onClick={() => setOpen(r.guestId)} aria-haspopup="dialog" aria-label={`Why this number for ${safeName(r.name)}`}>
                    {safeName(r.name)}
                  </button>{" "}
                  {r.vip ? <Chip tone="brass" icon={<Crown size={12} aria-hidden="true" />}>VIP</Chip> : null}
                  <div className="cx-small cx-muted" style={{ overflowWrap: "anywhere" }}>{r.email}</div>
                </td>
                <td>
                  <StatusChip status={r.status} extra={r.status === "WAITLISTED" && r.waitlistPosition ? `#${r.waitlistPosition}` : undefined} />
                  {r.silentVip ? <div className="cx-small" style={{ marginTop: 4 }}><Chip tone="danger">Silent VIP</Chip></div> : null}
                  {r.bounced ? <div className="cx-small" style={{ marginTop: 4 }}><Chip tone="noreply">Bounced</Chip></div> : null}
                </td>
                <td className="num"><strong>{r.seats}</strong></td>
                <td className="num">{r.requestedSeats || "-"}</td>
                <td>{r.dietary.length ? dietaryWords(r.dietary) : <span className="cx-muted">-</span>}</td>
                <td className="cx-small" style={{ minWidth: 200 }}>{r.reason}{r.plusOneUnknown ? " (plus-one count unclear)" : ""}</td>
              </tr>
            ))}
            {shown.length === 0 ? (
              <tr><td colSpan={7} className="cx-muted" style={{ textAlign: "center", padding: "var(--s6)" }}>No guest matches these filters.</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {open ? <WhyThisNumber view={view} runId={runId} guestId={open} onChanged={onChanged} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}
