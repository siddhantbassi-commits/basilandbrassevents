"use client";
import "./console.css";
import { useId, useState } from "react";
import { Ban, Crown, DoorClosed, UserCheck } from "lucide-react";
import type { RunView } from "@/lib/types";
import { cancelRun, closeRun, overrideGuest } from "@/lib/client/api";
import { ConfirmDialog, Notice, useAnnouncer } from "./ui";
import { istStamp, safeName } from "./fmt";
import ShareWithClient from "./ShareWithClient";

export default function HostControls({ view, runId, onChanged }: { view: RunView; runId: string; onChanged?: () => void }) {
  const uid = useId();
  const { announce, region } = useAnnouncer();
  const [confirm, setConfirm] = useState<null | "close" | "cancel">(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<Record<string, { seats: string; reason: string }>>({});
  const [workingVip, setWorkingVip] = useState<string | null>(null);

  const phase = view.run.phase;
  const open = phase === "OPEN";
  const why = phase === "CLOSED" ? "The window is closed and the final headcount has gone to the host." : phase === "CANCELLED" ? "This run was cancelled." : phase === "CLOSING" ? "The window is closing right now." : "";
  const silent = view.outcome.rows.filter((r) => r.silentVip);

  const act = async (what: "close" | "cancel") => {
    setBusy(true);
    const r = what === "close" ? await closeRun(runId) : await cancelRun(runId);
    setBusy(false);
    setConfirm(null);
    if (r.ok) {
      announce("ok", typeof r.message === "string" ? r.message : what === "close" ? "The window was closed and the final headcount was sent." : "The run was cancelled.");
      onChanged?.();
    } else announce("error", r.message);
  };

  const count = async (guestId: string, name: string) => {
    const f = form[guestId] ?? { seats: "1", reason: "" };
    const seats = Number(f.seats);
    if (!Number.isInteger(seats) || seats < 1 || seats > 60) { announce("error", "Seats must be a whole number from 1 to 60 (the guest plus any plus-ones)."); return; }
    if (f.reason.trim().length < 3) { announce("error", "A reason is required, for example: confirmed by phone."); return; }
    setWorkingVip(guestId);
    const r = await overrideGuest(runId, guestId, seats, f.reason.trim());
    setWorkingVip(null);
    if (r.ok) {
      announce("ok", `${safeName(name)} is now counted with ${seats} ${seats === 1 ? "seat" : "seats"}. The reason is on record.`);
      setForm((s) => { const { [guestId]: _gone, ...rest } = s; void _gone; return rest; });
      onChanged?.();
    } else announce("error", r.message);
  };

  return (
    <div id="host-controls">
      <div className="cx-panel">
        <h3 style={{ marginTop: 0 }}>The window</h3>
        <p className="cx-muted" style={{ marginTop: 0 }}>
          {open ? `Closes ${istStamp(view.run.closesAt)} on its own. You can end it sooner, or call the whole run off.` : why}
        </p>
        <div className="cx-row">
          <button type="button" className="cx-btn cx-btn--gold" onClick={() => setConfirm("close")} disabled={!open} aria-describedby={`${uid}-why`}>
            <DoorClosed size={18} aria-hidden="true" /> Close window now
          </button>
          <button type="button" className="cx-btn cx-btn--danger" onClick={() => setConfirm("cancel")} disabled={!open} aria-describedby={`${uid}-why`}>
            <Ban size={18} aria-hidden="true" /> Cancel run
          </button>
        </div>
        <p id={`${uid}-why`} className="cx-help" style={{ marginTop: "var(--s3)" }}>
          {open ? "Closing sends the one Final headcount email to the host, tells guests whether they are confirmed or waitlisted, and escalates silent VIPs. Cancelling sends nothing more to anyone." : `Disabled: ${why}`}
        </p>
      </div>

      <div className="cx-panel" style={{ marginTop: "var(--s4)" }}>
        <h3 style={{ marginTop: 0 }}><Crown size={20} aria-hidden="true" style={{ verticalAlign: "-3px" }} /> Silent VIPs</h3>
        {silent.length === 0 ? (
          <p className="cx-muted" style={{ margin: 0 }}>No VIP is silent right now. If a VIP has not replied you can count them in here, with a reason.</p>
        ) : (
          <>
            <p className="cx-muted" style={{ marginTop: 0 }}>
              These VIPs have sent no reply, so they are not counted. If you know they are coming (a phone call, a word at the door), count them in. A reason is required and is kept in the audit log.
              {!open ? " Disabled because the window is no longer open: the count can no longer be changed." : ""}
            </p>
            <div className="cx-stack">
              {silent.map((r) => {
                const f = form[r.guestId] ?? { seats: "1", reason: "" };
                return (
                  <form key={r.guestId} className="cx-panel cx-panel--tight" style={{ background: "var(--bg-sunken)" }} onSubmit={(e) => { e.preventDefault(); void count(r.guestId, r.name); }} aria-label={`Count in ${safeName(r.name)}`}>
                    <strong>{safeName(r.name)}</strong> <span className="cx-muted cx-small">{r.guestId} · {r.email}</span>
                    <div className="cx-row" style={{ alignItems: "flex-end", marginTop: "var(--s2)" }}>
                      <div className="cx-field" style={{ margin: 0, width: 110 }}>
                        <label htmlFor={`${uid}-${r.guestId}-s`}>Seats</label>
                        <input id={`${uid}-${r.guestId}-s`} className="cx-input" type="number" min={1} max={60} step={1} value={f.seats} onChange={(e) => setForm((s) => ({ ...s, [r.guestId]: { ...f, seats: e.target.value } }))} disabled={!open} required />
                      </div>
                      <div className="cx-field" style={{ margin: 0, flex: "1 1 220px" }}>
                        <label htmlFor={`${uid}-${r.guestId}-r`}>Reason (required)</label>
                        <input id={`${uid}-${r.guestId}-r`} className="cx-input" type="text" placeholder="Confirmed by phone on Friday" value={f.reason} onChange={(e) => setForm((s) => ({ ...s, [r.guestId]: { ...f, reason: e.target.value } }))} disabled={!open} required minLength={3} maxLength={300} />
                      </div>
                      <button type="submit" className="cx-btn cx-btn--gold" disabled={!open || workingVip === r.guestId}>
                        <UserCheck size={18} aria-hidden="true" /> {workingVip === r.guestId ? "Saving..." : "Count them in"}
                      </button>
                    </div>
                  </form>
                );
              })}
            </div>
          </>
        )}
      </div>

      <ShareWithClient runId={runId} disabled={phase === "CANCELLED"} />

      <div style={{ marginTop: "var(--s3)" }}>{region}</div>
      {phase === "CLOSED" ? <Notice tone="ok" title="This event is closed."><p>The final headcount has been sent to the host. Late replies are stored and shown but never change it.</p></Notice> : null}

      <ConfirmDialog
        open={confirm === "close"}
        title="Close the window now?"
        titleId={`${uid}-cc`}
        confirmLabel="Close it now"
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void act("close")}
        body={<p>Everyone is frozen exactly as they stand: {view.outcome.totalHeadcount} {view.outcome.totalHeadcount === 1 ? "person" : "people"} seated, {view.outcome.waitlist.length} on the waitlist. The host gets the one Final headcount email, guests are told confirmed or waitlisted, and silent VIPs are escalated. This cannot be undone.</p>}
      />
      <ConfirmDialog
        open={confirm === "cancel"}
        title="Cancel this run?"
        titleId={`${uid}-cx`}
        confirmLabel="Cancel the run"
        danger
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void act("cancel")}
        body={<p>No more emails of any kind go out for this event, and no Final headcount is sent. The record stays visible here. This cannot be undone. Start again by uploading the roster once more.</p>}
      />
    </div>
  );
}
