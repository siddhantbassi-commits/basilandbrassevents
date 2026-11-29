"use client";
import type { GuestRow } from "@/lib/types";
import { formatIst } from "@/lib/engine/client";
import { STATUS, dietarySummary } from "./labels";

/** The accessible view: a real <table> of every guest. This is also what screen readers should use. */
export default function StageTable({ rows, caption }: { rows: GuestRow[]; caption: string }) {
  return (
    <div className="stg-tablewrap" tabIndex={0} role="region" aria-label="Every guest, as a table">
      <table className="stg-table">
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">ID</th>
            <th scope="col">Guest</th>
            <th scope="col">Status</th>
            <th scope="col">Seats held</th>
            <th scope="col">Requested</th>
            <th scope="col">Dietary</th>
            <th scope="col">Decided</th>
            <th scope="col">Why</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.guestId}>
              <th scope="row">{r.guestId}</th>
              <td>{r.name}{r.vip ? " (VIP)" : ""}</td>
              <td>{STATUS[r.status].word}{r.waitlistPosition ? ` #${r.waitlistPosition}` : ""}</td>
              <td>{r.seats}</td>
              <td>{r.requestedSeats}</td>
              <td>{dietarySummary(r)}</td>
              <td>{r.decidedAt ? formatIst(r.decidedAt) : "Not yet"}</td>
              <td>{r.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
