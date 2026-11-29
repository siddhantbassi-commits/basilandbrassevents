/** CSV for the caterer brief. Pure. Cells that could be read as spreadsheet formulas are neutralised. */
import type { GuestRow } from "@/lib/types";
import { allergyParties, allergyTotals } from "@/lib/allergy";
import { dietaryWords, type PlanTable } from "./tablePlan";

const neutralise = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);

export function csvCell(v: string | number | boolean | null | undefined): string {
  const s = neutralise(v === null || v === undefined ? "" : String(v));
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const csvLine = (cells: (string | number | boolean | null | undefined)[]) => cells.map(csvCell).join(",");

export interface BriefInput {
  eventId: string;
  eventName: string;
  capacity: number;
  totalHeadcount: number;
  provisional: boolean;
  dietary: { label: string; count: number }[];
  rows: GuestRow[];
  tables: PlanTable[];
}

export function buildCatererCsv(b: BriefInput): string {
  const tableOf = new Map<string, number>();
  for (const t of b.tables) for (const p of t.parties) tableOf.set(p.guestId, t.number);
  const lines: string[] = [
    csvLine(["Event", b.eventName]),
    csvLine(["Event id", b.eventId]),
    csvLine(["Status", b.provisional ? "PROVISIONAL (window still open)" : "FINAL"]),
    csvLine(["Venue capacity", b.capacity]),
    csvLine(["Total headcount (guests plus plus-ones)", b.totalHeadcount]),
    "",
    csvLine(["Dietary requirement", "People"]),
    ...(b.dietary.length > 0 ? b.dietary.map((d) => csvLine([d.label, d.count])) : [csvLine(["none", 0])]),
    "",
    ...(allergyParties(b.rows).length > 0
      ? [csvLine(["SAFETY-CRITICAL ALLERGIES: tell the kitchen", "People"]), ...allergyTotals(b.rows).map((a) => csvLine([a.label, a.count])), ""]
      : []),
    csvLine(["Guest id", "Name", "Status", "Seats", "Table", "Dietary"]),
    ...b.rows.map((r) => csvLine([r.guestId, r.name, r.status, r.status === "ATTENDING" ? r.seats : 0, tableOf.get(r.guestId) ?? "", dietaryWords(r.dietary)])),
  ];
  return lines.join("\r\n") + "\r\n";
}

/** The plain-text version for the Copy button: what a host would paste into an email to the caterer. */
export function buildCatererText(b: BriefInput): string {
  const out = [
    `${b.eventName} (${b.eventId}): ${b.provisional ? "PROVISIONAL headcount, the RSVP window is still open" : "final headcount"}`,
    "",
    `Total headcount: ${b.totalHeadcount} (guests plus plus-ones, venue capacity ${b.capacity})`,
    "",
    "Dietary requirements:",
    ...(b.dietary.length > 0 ? b.dietary.map((d) => `${d.label}: ${d.count}`) : ["none"]),
    "",
    ...(allergyParties(b.rows).length > 0
      ? ["ALLERGIES (safety-critical, please confirm with the kitchen):", ...allergyParties(b.rows).map((p) => `${p.name}${p.seats > 1 ? ` (party of ${p.seats})` : ""}: ${p.needs.join(", ")}`), ""]
      : []),
    `Tables: ${b.tables.length} (about ${Math.max(...b.tables.map((t) => t.capacity), 0)} seats each)`,
  ];
  return out.join("\n");
}
