"use client";
import { useState } from "react";
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Ban, CheckCircle2, Clock, EyeOff, FlaskConical, Inbox } from "lucide-react";
import type { MessageRecord, MessageStatus } from "@/lib/types";
import { Chip } from "./ui";
import { KIND_LABEL, oneLine } from "./fmt";

const STATUS_TONE: Record<MessageStatus, { tone: "attending" | "pending" | "noreply" | "waitlisted" | "declined" | "brass"; label: string }> = {
  sent: { tone: "attending", label: "Sent" },
  sandboxed: { tone: "brass", label: "Sandboxed (kept here)" },
  queued: { tone: "waitlisted", label: "Queued" },
  failed: { tone: "noreply", label: "Failed" },
  received: { tone: "pending", label: "Received" },
  ignored: { tone: "declined", label: "Ignored" },
};

export function MessageStatusChip({ status }: { status: MessageStatus }) {
  const s = STATUS_TONE[status];
  const Icon = status === "sent" ? CheckCircle2 : status === "sandboxed" ? FlaskConical : status === "queued" ? Clock : status === "failed" ? AlertTriangle : status === "received" ? Inbox : EyeOff;
  return <Chip tone={s.tone} icon={<Icon size={14} aria-hidden="true" />}>{s.label}</Chip>;
}

export function KindChip({ m }: { m: MessageRecord }) {
  return <Chip tone={m.direction === "IN" ? "pending" : "brass"} icon={m.direction === "IN" ? <ArrowDownLeft size={14} aria-hidden="true" /> : <ArrowUpRight size={14} aria-hidden="true" />}>{KIND_LABEL[m.kind]}{m.kind === "REMINDER" || m.kind === "CLARIFY" ? ` ${m.seq}` : ""}</Chip>;
}

/** The body of one email: the Email preview / Plain text switch, then the locked-down frame (sandbox="") or the plain text. Used by the accordion item and the wide-screen reader. */
export function MailBody({ m }: { m: MessageRecord }) {
  const hasPreview = m.direction === "OUT" && typeof m.html === "string" && m.html.length > 0;
  const [view, setView] = useState<"preview" | "text">(hasPreview ? "preview" : "text");
  const mode = hasPreview ? view : "text";
  return (
    <>
      {hasPreview ? (
        <div className="cx-mailview" role="group" aria-label="How to show this email">
          <button type="button" className="cx-mailview__btn" aria-pressed={mode === "preview"} onClick={() => setView("preview")}>Email preview</button>
          <button type="button" className="cx-mailview__btn" aria-pressed={mode === "text"} onClick={() => setView("text")}>Plain text</button>
        </div>
      ) : null}
      {mode === "preview" && hasPreview ? (
        <div className="cx-mailframe">
          <div className="cx-mailframe__head">
            <div><span>From</span> {m.from}</div>
            <div><span>To</span> {m.to}</div>
            <div><span>Subject</span> <strong>{m.subject}</strong></div>
          </div>
          <iframe className="cx-mailframe__frame" title={`Preview of: ${m.subject || "email"}`} sandbox="" referrerPolicy="no-referrer" loading="lazy" srcDoc={m.html} />
        </div>
      ) : (
        <pre className="cx-mailitem__body">{`From: ${m.from}\nTo: ${m.to}\nSubject: ${m.subject}\n\n${m.body}`}{m.error ? `\n\n[delivery error: ${m.error}]` : ""}</pre>
      )}
    </>
  );
}

function MailMeta({ m, time, who, runLabel }: { m: MessageRecord; time: string; who?: string; runLabel?: string }) {
  return (
    <span className="cx-mailitem__meta">
      <KindChip m={m} />
      <MessageStatusChip status={m.status} />
      {runLabel ? <Chip tone="declined">{runLabel}</Chip> : null}
      <span>{m.direction === "OUT" ? `To ${oneLine(m.to, 60)}` : `From ${oneLine(m.from, 60)}`}{who ? ` (${who})` : ""}</span>
      <span>{time}</span>
    </span>
  );
}

function OddNote({ m }: { m: MessageRecord }) {
  return m.status === "ignored" || (m.direction === "IN" && !m.guestId) ? (
    <span className="cx-small" style={{ color: "var(--text-muted)" }}><Ban size={12} aria-hidden="true" style={{ verticalAlign: "-1px" }} /> {m.guestId ? "Ignored by the engine (for example an automatic reply)" : "Not matched to any guest"}</span>
  ) : null;
}

/** One email, exactly as stored. Outbound emails carry a styled preview (shown in a locked-down frame) next to the plain text. */
export function MailItem({ m, time, who, runLabel, fresh, index = 0 }: { m: MessageRecord; time: string; who?: string; runLabel?: string; fresh?: boolean; index?: number }) {
  return (
    <details className={`cx-mailitem cx-mailitem--${m.direction === "IN" ? "in" : "out"} ${fresh ? "cc-fresh" : "cc-fade"}`} style={fresh ? undefined : { animationDelay: `${Math.min(index, 12) * 28}ms` }}>
      <summary>
        <span className="cx-mailitem__subject">{m.subject || "(no subject)"}</span>
        <MailMeta m={m} time={time} who={who} runLabel={runLabel} />
        <OddNote m={m} />
      </summary>
      <MailBody m={m} />
    </details>
  );
}

/** Wide screens: one row of the message list. Pressing it opens the email in the reader beside the list. */
export function MailRow({ m, time, who, runLabel, selected, fresh, onSelect }: { m: MessageRecord; time: string; who?: string; runLabel?: string; selected: boolean; fresh?: boolean; onSelect: () => void }) {
  return (
    <button type="button" className={`cx-mailrow cx-mailitem--${m.direction === "IN" ? "in" : "out"} ${fresh ? "cc-fresh" : ""}`} aria-current={selected ? "true" : undefined} onClick={onSelect}>
      <span className="cx-mailitem__subject">{m.subject || "(no subject)"}</span>
      <MailMeta m={m} time={time} who={who} runLabel={runLabel} />
      <OddNote m={m} />
    </button>
  );
}

/** Wide screens: the open email, with its header, beside the list. */
export function MailReader({ m, time, who, runLabel, children }: { m: MessageRecord; time: string; who?: string; runLabel?: string; children?: React.ReactNode }) {
  return (
    <article className="cx-mailreader" aria-label="The open email">
      <header className="cx-mailreader__head">
        <h3>{m.subject || "(no subject)"}</h3>
        <MailMeta m={m} time={time} who={who} runLabel={runLabel} />
        {children}
      </header>
      <MailBody key={m.id} m={m} />
    </article>
  );
}
