"use client";
import { allergyParties } from "@/lib/allergy";
import "./console.css";
import { useEffect, useMemo, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { Clipboard, Download, FileText, Printer, ShieldCheck, Table2, Ticket } from "lucide-react";
import type { RunView } from "@/lib/types";
import { Notice, useAnnouncer } from "./ui";
import { buildCatererCsv, buildCatererText, type BriefInput } from "./csv";
import { placeCards, planTables, seatedParties, type PlaceCard, type PlanTable } from "./tablePlan";
import { istStamp, safeName } from "./fmt";
import { detailLines } from "@/lib/engine/event-details";

type Sheet = "brief" | "cards" | "plan";

export function briefInputOf(view: RunView, tableSize: number): BriefInput & { tables: PlanTable[]; cards: PlaceCard[] } {
  const src = view.final ?? view.outcome;
  const tables = planTables(seatedParties(src.rows), tableSize);
  return {
    eventId: view.run.eventId,
    eventName: view.run.eventName,
    capacity: view.run.capacity,
    totalHeadcount: src.totalHeadcount,
    provisional: !view.final,
    dietary: src.dietary,
    rows: src.rows,
    tables,
    cards: placeCards(tables),
    ...(view.run.details ? { details: view.run.details } : {}),
  };
}

function BriefSheet({ b, view }: { b: ReturnType<typeof briefInputOf>; view: RunView }) {
  return (
    <div className="cx-sheet">
      <p className="cx-eyebrow" style={{ color: "#7d5d14" }}>Basil &amp; Brass Events · Caterer brief</p>
      <h2 style={{ fontSize: "2rem" }}>{safeName(b.eventName)}</h2>
      <p className="cx-muted" style={{ marginTop: 0 }}>Event {b.eventId}. {b.provisional ? "PROVISIONAL: the RSVP window is still open, so this number can still change." : `Final, frozen when the RSVP window closed${view.run.closedAt ? ` (${istStamp(view.run.closedAt)})` : ""}.`}</p>
      {detailLines(b.details).length > 0 ? (
        <dl data-testid="brief-details" style={{ margin: "12px 0 0", display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 14px" }}>
          {detailLines(b.details).map((l) => <div key={l.label} style={{ display: "contents" }}><dt style={{ fontWeight: 700 }}>{l.label}</dt><dd style={{ margin: 0 }}>{safeName(l.value)}</dd></div>)}
        </dl>
      ) : null}
      <div className="cx-bigcount" aria-label={`Total headcount ${b.totalHeadcount}`}>{b.totalHeadcount}</div>
      <p style={{ marginTop: 4 }}>people to cater for (guests plus plus-ones). Venue capacity {b.capacity}.</p>
      <h3 style={{ marginTop: 24 }}>Dietary requirements</h3>
      {b.dietary.length === 0 ? <p>None stated.</p> : (
        <table>
          <thead><tr><th scope="col">Requirement</th><th scope="col" className="num">People</th></tr></thead>
          <tbody>{b.dietary.map((d) => <tr key={d.label}><td>{d.label}</td><td className="num">{d.count}</td></tr>)}</tbody>
        </table>
      )}
      {allergyParties(b.rows).length > 0 ? (
        <div role="note" aria-label="Allergies" style={{ marginTop: 20, border: "2px solid #b3261e", borderRadius: 10, padding: "12px 16px", background: "#fdecea", color: "#4a0f0b" }}>
          <h3 style={{ margin: "0 0 6px", color: "#8c1d18" }}>Allergies: tell the kitchen</h3>
          <p style={{ margin: "0 0 8px" }}>These are allergies, not preferences. Please confirm with the kitchen how each will be handled. Seated guests only.</p>
          <ul style={{ margin: 0, paddingLeft: 20 }}>
            {allergyParties(b.rows).map((p) => <li key={p.guestId}><strong>{safeName(p.name)}</strong>{p.seats > 1 ? ` (party of ${p.seats})` : ""}: {p.needs.join(", ")}</li>)}
          </ul>
        </div>
      ) : null}
      <p className="cx-muted" style={{ marginTop: 20, fontSize: "0.85rem" }}>
        Counted per person, over seated people only. Seating: {b.tables.length} {b.tables.length === 1 ? "table" : "tables"}. Basil & Brass Events prepared this sheet; it has not been sent to anyone. The host decides what goes to the caterer.
      </p>
    </div>
  );
}

function CardsSheet({ b }: { b: ReturnType<typeof briefInputOf> }) {
  return (
    <div className="cx-sheet">
      <h2>Place cards{b.provisional ? " (provisional)" : ""}</h2>
      <div className="cx-cards">
        {b.cards.map((c) => (
          <div className="cx-placecard" key={c.key}>
            <div className="name">{c.guestOf ? c.name : safeName(c.name)}{c.vip ? " ★" : ""}</div>
            {c.guestOf ? <div className="diet">Guest of {safeName(c.guestOf)}</div> : null}
            <div className="tbl">Table {c.table}</div>
            {c.diet ? <div className="diet">{c.diet}</div> : null}
          </div>
        ))}
      </div>
      {b.cards.length === 0 ? <p>No one is seated yet.</p> : null}
    </div>
  );
}

function PlanSheet({ b, size }: { b: ReturnType<typeof briefInputOf>; size: number }) {
  return (
    <div className="cx-sheet">
      <h2>Table plan{b.provisional ? " (provisional)" : ""}</h2>
      <p className="cx-muted" style={{ marginTop: 0 }}>Tables of {size}. Table 1 is nearest the stage. Plus-ones always sit with their guest; VIPs are placed first.</p>
      <div className="cx-tables">
        {b.tables.map((t) => (
          <div className="cx-tbl" key={t.number}>
            <h4>Table {t.number}</h4>
            <ul>
              {t.parties.map((p) => <li key={p.guestId}>{safeName(p.name)}{p.vip ? " ★" : ""}{p.seats > 1 ? ` (+${p.seats - 1})` : ""}</li>)}
            </ul>
            <div className="fill">{t.used} of {t.capacity} seats used</div>
          </div>
        ))}
      </div>
      {b.tables.length === 0 ? <p>No one is seated yet.</p> : null}
    </div>
  );
}

export default function CatererBrief({ view }: { view: RunView; runId: string; onChanged?: () => void }) {
  const [sheet, setSheet] = useState<Sheet>("brief");
  const [size, setSize] = useState(8);
  const [printing, setPrinting] = useState<Sheet | null>(null);
  const { announce, region } = useAnnouncer();
  const b = useMemo(() => briefInputOf(view, size), [view, size]);

  useEffect(() => {
    const before = () => flushSync(() => setPrinting(sheet));
    const after = () => setPrinting(null);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => { window.removeEventListener("beforeprint", before); window.removeEventListener("afterprint", after); };
  }, [sheet]);

  const download = () => {
    const blob = new Blob(["﻿" + buildCatererCsv(b)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${b.eventId.replace(/[^A-Za-z0-9_-]/g, "_")}-caterer-brief${b.provisional ? "-provisional" : ""}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    announce("ok", "The CSV was downloaded.");
  };

  const copy = async () => {
    const text = buildCatererText(b);
    try {
      await navigator.clipboard.writeText(text);
      announce("ok", "Copied. Paste it into your email to the caterer.");
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      announce(ok ? "ok" : "error", ok ? "Copied. Paste it into your email to the caterer." : "Your browser blocked copying. Select the text in the brief and copy it by hand.");
    }
  };

  const tabBtn = (k: Sheet, label: string, Icon: typeof FileText) => (
    <button type="button" key={k} className={`cx-btn cx-btn--sm ${sheet === k ? "" : "cx-btn--ghost"}`} aria-pressed={sheet === k} onClick={() => setSheet(k)}>
      <Icon size={16} aria-hidden="true" /> {label}
    </button>
  );

  const body = printing ?? sheet;
  const content = body === "brief" ? <BriefSheet b={b} view={view} /> : body === "cards" ? <CardsSheet b={b} /> : <PlanSheet b={b} size={size} />;

  return (
    <div id="caterer-brief">
      <Notice tone="info" title="Basil & Brass Events never contacts the caterer.">
        <p>This brief is for you, the host, to send. Nothing here is emailed to anyone; we only prepare the numbers.</p>
      </Notice>
      {b.provisional && view.run.phase === "OPEN" ? (
        <div style={{ marginTop: "var(--s3)" }}>
          <Notice tone="warn" title="Provisional until the window closes">
            <p>The count is {b.totalHeadcount} now and could still land anywhere from {view.outcome.projectedMin} to {view.outcome.projectedMax}. Wait for the final number before you send this to the caterer.</p>
          </Notice>
        </div>
      ) : null}
      <div className="cx-row cx-noprint" style={{ margin: "var(--s4) 0" }} role="group" aria-label="Sheet">
        {tabBtn("brief", "Caterer brief", FileText)}
        {tabBtn("cards", "Place cards", Ticket)}
        {tabBtn("plan", "Table plan", Table2)}
        {sheet !== "brief" ? (
          <label className="cx-row" style={{ gap: 8 }}>
            <span className="cx-label">Table size</span>
            <select className="cx-select" style={{ width: "auto" }} value={size} onChange={(e) => setSize(Number(e.target.value))} aria-label="Seats per table">
              {[6, 8, 10, 12].map((n) => <option key={n} value={n}>{n} seats</option>)}
            </select>
          </label>
        ) : null}
      </div>
      <div className="cx-row cx-noprint" style={{ marginBottom: "var(--s4)" }}>
        <button type="button" className="cx-btn cx-btn--gold" onClick={() => window.print()}><Printer size={18} aria-hidden="true" /> Print this sheet</button>
        <button type="button" className="cx-btn cx-btn--ghost" onClick={download}><Download size={18} aria-hidden="true" /> Download CSV</button>
        <button type="button" className="cx-btn cx-btn--ghost" onClick={() => void copy()}><Clipboard size={18} aria-hidden="true" /> Copy text</button>
      </div>
      <div className="cx-noprint">{region}</div>
      <div className="cx-noprint">{content}</div>
      {printing ? createPortal(<div className="cx-print-root">{content}</div>, document.body) : null}
      <p className="cx-help cx-noprint" style={{ marginTop: "var(--s3)" }}><ShieldCheck size={14} aria-hidden="true" style={{ verticalAlign: "-2px" }} /> Printing gives clean pages: only the sheet you are looking at, on white.</p>
    </div>
  );
}
