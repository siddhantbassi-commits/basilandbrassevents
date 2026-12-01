"use client";
import "./console.css";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, FlaskConical, RefreshCw, Send, Upload, XCircle } from "lucide-react";
import type { EventDetails, Issue, MailMode } from "@/lib/types";
import { summariseEventDetails } from "@/lib/engine/event-details";
import { uploadRoster, validateRoster, type ApiFail } from "@/lib/client/api";
import { peekEvent, type EventPeek } from "./xlsxPeek";
import { Notice, Spinner } from "./ui";
import Spark from "@/components/motion/Spark";
import { minutesWords } from "./fmt";

type Checked =
  | { kind: "ready"; eventId?: string; guestCount?: number; warnings: Issue[]; peek: EventPeek | null; details?: EventDetails }
  | { kind: "problems"; message: string; errors: Issue[]; warnings: Issue[]; status: number; peek: EventPeek | null };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function where(i: Issue): string {
  const parts: string[] = [];
  if (i.sheet) parts.push(i.sheet === "File" ? "The file" : `Sheet ${i.sheet}`);
  if (i.row !== undefined) parts.push(`row ${i.row}`);
  if (i.column) parts.push(`column ${i.column}`);
  if (i.guestId) parts.push(`guest ${i.guestId}`);
  return parts.join(", ");
}

function IssueList({ issues, tone }: { issues: Issue[]; tone: "error" | "warn" }) {
  return (
    <ul className={`cx-issues ${tone === "warn" ? "cx-issues--warn" : ""}`}>
      {issues.map((i, n) => (
        <li key={`${i.code}-${n}`} style={{ ["--i" as string]: n }}>
          {where(i) ? <span className="where">{where(i)}</span> : null}
          {i.message}
        </li>
      ))}
    </ul>
  );
}

export default function RosterUpload({ compact = false }: { compact?: boolean }) {
  const router = useRouter();
  const uid = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<"idle" | "checking" | "sending">("idle");
  const [checked, setChecked] = useState<Checked | null>(null);
  const [failure, setFailure] = useState<ApiFail | null>(null);
  const [drag, setDrag] = useState(false);
  const [mailMode, setMailMode] = useState<MailMode>("live");
  const [sampleError, setSampleError] = useState<string | null>(null);

  const reset = useCallback(() => {
    setFile(null);
    setChecked(null);
    setFailure(null);
    setBusy("idle");
    setSampleError(null);
    if (inputRef.current) inputRef.current.value = "";
  }, []);

  const check = useCallback(async (f: File) => {
    setFile(f);
    setChecked(null);
    setFailure(null);
    setSampleError(null);
    if (!/\.xlsx$/i.test(f.name)) {
      setChecked({ kind: "problems", message: "That is not an .xlsx file.", errors: [{ severity: "error", code: "NOT_XLSX", sheet: "File", message: `"${f.name}" is not an Excel .xlsx workbook. Save the roster as .xlsx (Excel or Google Sheets, File, Download, Microsoft Excel) and choose it again.` }], warnings: [], status: 415, peek: null });
      return;
    }
    setBusy("checking");
    const [r, peek] = await Promise.all([validateRoster(f), peekEvent(f)]);
    setBusy("idle");
    if (r.ok) setChecked({ kind: "ready", eventId: r.eventId, guestCount: r.guestCount, warnings: r.warnings ?? [], peek, ...(r.details ? { details: r.details } : {}) });
    else if (r.status === 429 || r.status === 0 || r.status >= 500 || (r.status === 400 && r.errors.length === 0)) setFailure(r);
    else setChecked({ kind: "problems", message: r.message, errors: r.errors, warnings: r.warnings, status: r.status, peek });
  }, []);

  const send = useCallback(async () => {
    if (!file) return;
    setBusy("sending");
    setFailure(null);
    const r = await uploadRoster(file, { mailMode });
    if (r.ok) {
      router.push(`/events/${encodeURIComponent(r.runId)}`);
      return;
    }
    setBusy("idle");
    if (r.status === 422 && r.errors.length > 0) setChecked({ kind: "problems", message: r.message, errors: r.errors, warnings: r.warnings, status: 422, peek: null });
    setFailure(r);
  }, [file, mailMode, router]);

  const trySample = useCallback(async () => {
    setSampleError(null);
    setBusy("checking");
    try {
      const res = await fetch("/BasilBrass_Input_Template.xlsx", { cache: "no-store" });
      if (!res.ok) throw new Error("missing");
      const blob = await res.blob();
      await check(new File([blob], "BasilBrass_Input_Template.xlsx", { type: blob.type || "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    } catch {
      setBusy("idle");
      setSampleError("The sample roster could not be loaded. Check your connection and try again.");
    }
  }, [check]);

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDrag(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void check(f);
  };

  const peek = checked?.peek ?? null;
  const headingId = `${uid}-h`;
  const Heading = compact ? "h3" : "h2";

  // A file chosen (or set by a script) before React finished loading never fired onChange: pick it up now.
  useEffect(() => {
    const f = inputRef.current?.files?.[0];
    if (f) void check(f);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <section aria-labelledby={headingId} className="cx-rosterupload" data-compact={compact ? "1" : "0"}>
      <div
        className={`cx-ticket ${compact ? "cx-ticket--compact" : ""} ${drag ? "cx-ticket--drag" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
      >
        <p className="cx-ticket__admit">Admit one roster</p>
        <Heading id={headingId} style={{ fontSize: compact ? "1.4rem" : "2rem" }}>
          {file ? file.name : "Drop your roster on the ticket"}
        </Heading>
        <p className="cx-muted" style={{ margin: "0 auto var(--s4)", maxWidth: "48ch" }}>
          {file ? `${(file.size / 1024).toFixed(file.size < 10240 ? 1 : 0)} KB, .xlsx` : "One .xlsx file with a Guests sheet and an Event sheet. It is checked first. Nothing is sent to anyone until you press Send invitations."}
        </p>
        <input
          ref={inputRef}
          id="roster-file"
          name="file"
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void check(f); }}
          disabled={busy === "sending"}
        />
        <div className="cx-row" style={{ justifyContent: "center" }}>
          <label htmlFor="roster-file" className="cx-btn cx-btn--gold" style={{ cursor: "pointer" }}>
            <Upload size={18} aria-hidden="true" className="cx-icon" /> {file ? "Choose a different file" : "Choose a file"}
          </label>
          <button type="button" className="cx-btn cx-btn--ghost" onClick={() => void trySample()} disabled={busy !== "idle"}>
            <FlaskConical size={18} aria-hidden="true" className="cx-icon" /> Try the sample roster
          </button>
        </div>
        <p className="cx-small" style={{ margin: "var(--s4) 0 0" }}>
          <a href="/BasilBrass_Input_Template.xlsx" download><Download size={14} aria-hidden="true" style={{ verticalAlign: "-2px" }} /> Download the blank template</a>
          {" · "}
          <a href="/BasilBrass_Input_Template_with_details.xlsx" download><Download size={14} aria-hidden="true" style={{ verticalAlign: "-2px" }} /> Template with event details (date, venue)</a>
        </p>
      </div>

      <div aria-live="polite" aria-atomic="false" style={{ marginTop: "var(--s4)" }}>
        {busy === "checking" ? <Spinner label="Checking the roster. Nothing is being sent." /> : null}
        {busy === "sending" ? <Spinner label="Sending the first invitations..." /> : null}
        {sampleError ? <Notice tone="error" role="alert">{sampleError}</Notice> : null}

        {checked?.kind === "ready" && busy !== "sending" ? (
          <div className="cx-panel cc-swap" data-testid="roster-ready" style={{ position: "relative" }}>
            <span style={{ position: "absolute", left: 34, top: 40 }}><Spark burst={1} count={14} radius={52} /></span>
            <Notice tone="ok" title={`Ready: ${checked.eventId ?? peek?.eventId ?? "event"}, ${plural(checked.guestCount ?? 0, "guest", "guests")}${peek?.capacity !== undefined ? `, capacity ${peek.capacity}` : ""}`}>
              <p>
                {peek?.eventName ? <>{peek.eventName}. </> : null}
                {peek?.windowMinutes !== undefined ? <>The window stays open {minutesWords(peek.windowMinutes)}{peek.gapMinutes !== undefined ? `, with a reminder every ${minutesWords(peek.gapMinutes)} to anyone who has not answered (at most two)` : ""}. </> : null}
                Every guest will get one email with three questions. Nothing has been sent yet.
              </p>
            </Notice>
            {summariseEventDetails(checked.details) ? (
              <p data-testid="roster-details" style={{ marginTop: "var(--s3)" }}><strong>Event details found:</strong> {summariseEventDetails(checked.details)}. They go into the guest emails, a calendar invite and the caterer brief.</p>
            ) : null}
            {checked.warnings.length > 0 ? (
              <>
                <h3 style={{ marginTop: "var(--s4)", fontSize: "1.1rem" }}><AlertTriangle size={16} aria-hidden="true" style={{ verticalAlign: "-2px" }} /> {plural(checked.warnings.length, "warning", "warnings")}. These do not stop the run.</h3>
                <IssueList issues={checked.warnings} tone="warn" />
              </>
            ) : null}
            {mailMode === "sandbox" ? <p className="cx-help" style={{ marginTop: "var(--s3)" }}>Mail mode: sandbox. Nothing will leave Basil & Brass Events; every message lands in the Mail Room only.</p> : null}
            <div className="cx-row" style={{ marginTop: "var(--s4)" }}>
              <button type="button" className="cx-btn cx-btn--gold" onClick={() => void send()}>
                <Send size={18} aria-hidden="true" className="cx-icon" /> Send invitations
              </button>
              <button type="button" className="cx-btn cx-btn--ghost" onClick={reset}>
                <RefreshCw size={18} aria-hidden="true" className="cx-icon" /> Check another file
              </button>
            </div>
          </div>
        ) : null}

        {checked?.kind === "problems" && busy !== "sending" ? (
          <div className="cx-panel cc-swap" data-testid="roster-problems">
            <Notice tone="error" title={checked.errors.length > 0 ? `${plural(checked.errors.length, "problem", "problems")} found. Nothing was sent to any guest.` : checked.message} role="alert">
              <p>Fix everything below in the spreadsheet, then choose the file again. All problems are listed in one pass.</p>
            </Notice>
            {checked.errors.length > 0 ? <IssueList issues={checked.errors} tone="error" /> : null}
            {checked.warnings.length > 0 ? (
              <>
                <h3 style={{ marginTop: "var(--s4)", fontSize: "1.1rem" }}>Also worth knowing</h3>
                <IssueList issues={checked.warnings} tone="warn" />
              </>
            ) : null}
            <div className="cx-row" style={{ marginTop: "var(--s4)" }}>
              <button type="button" className="cx-btn cx-btn--gold" onClick={reset}>
                <RefreshCw size={18} aria-hidden="true" className="cx-icon" /> Check another file
              </button>
            </div>
          </div>
        ) : null}

        {failure && !(checked?.kind === "problems" && failure.status === 422) ? (
          <Notice tone="error" role="alert" title={failure.status === 429 ? "Easy there: too many uploads from this connection." : failure.status === 0 ? "Could not reach the server." : "That did not go through."}>
            <p>{failure.status === 429 ? "The desk limits uploads so a public link cannot be used to flood anyone's inbox. Wait a little while and try again." : failure.message}</p>
            {file && busy === "idle" ? (
              <div className="cx-row" style={{ marginTop: "var(--s3)" }}>
                <button type="button" className="cx-btn cx-btn--ghost cx-btn--sm" onClick={() => void check(file)}><RefreshCw size={16} aria-hidden="true" /> Try again</button>
              </div>
            ) : null}
          </Notice>
        ) : null}
        {checked?.kind === "problems" && failure?.status === 422 && failure.hostNotified !== undefined ? (
          <p className="cx-help" style={{ marginTop: "var(--s2)" }}>{failure.hostNotified ? "The host was emailed what is wrong." : "No host address could be read, so nobody was emailed."}</p>
        ) : null}
      </div>

      <details className="cx-advanced" style={{ marginTop: "var(--s4)" }}>
        <summary className="cx-btn cx-btn--link" style={{ display: "inline-flex" }}><FileSpreadsheet size={16} aria-hidden="true" /> Advanced</summary>
        <fieldset className="cx-panel cx-panel--tight" style={{ border: "1px solid var(--line)", marginTop: "var(--s2)" }}>
          <legend className="cx-label" style={{ padding: "0 var(--s2)" }}>Mail mode</legend>
          <label className="cx-check">
            <input type="radio" name={`${uid}-mode`} value="live" checked={mailMode === "live"} onChange={() => setMailMode("live")} />
            <span><strong>Live.</strong> Real emails go to real guest addresses. Addresses on reserved test domains (such as example.com) are always kept in the sandbox.</span>
          </label>
          <label className="cx-check">
            <input type="radio" name={`${uid}-mode`} value="sandbox" checked={mailMode === "sandbox"} onChange={() => setMailMode("sandbox")} />
            <span><strong>Sandbox.</strong> Nothing leaves Basil & Brass Events. Every message is stored in the Mail Room, so you can watch a whole event play out safely.</span>
          </label>
          <p className="cx-help" style={{ marginTop: "var(--s2)" }}>A server set to sandbox stays in sandbox whatever you pick here.</p>
        </fieldset>
      </details>
      {!compact ? (
        <p className="cx-help" style={{ marginTop: "var(--s3)" }}>
          <CheckCircle2 size={14} aria-hidden="true" style={{ verticalAlign: "-2px", color: "var(--attending)" }} /> Checking a file sends nothing, and a bad file is never half-processed. <XCircle size={14} aria-hidden="true" style={{ verticalAlign: "-2px", color: "var(--danger)" }} /> Problems are listed in full, by sheet, row and column.
        </p>
      ) : null}
    </section>
  );
}
