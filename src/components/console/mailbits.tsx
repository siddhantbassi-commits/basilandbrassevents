"use client";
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

/** One email, exactly as stored: subject and body are shown verbatim as plain text (never as HTML). */
export function MailItem({ m, time, who, runLabel }: { m: MessageRecord; time: string; who?: string; runLabel?: string }) {
  return (
    <details className={`cx-mailitem cx-mailitem--${m.direction === "IN" ? "in" : "out"}`}>
      <summary>
        <span className="cx-mailitem__subject">{m.subject || "(no subject)"}</span>
        <span className="cx-mailitem__meta">
          <KindChip m={m} />
          <MessageStatusChip status={m.status} />
          {runLabel ? <Chip tone="declined">{runLabel}</Chip> : null}
          <span>{m.direction === "OUT" ? `To ${oneLine(m.to, 60)}` : `From ${oneLine(m.from, 60)}`}{who ? ` (${who})` : ""}</span>
          <span>{time}</span>
        </span>
        {m.status === "ignored" || (m.direction === "IN" && !m.guestId) ? (
          <span className="cx-small" style={{ color: "var(--text-muted)" }}><Ban size={12} aria-hidden="true" style={{ verticalAlign: "-1px" }} /> {m.guestId ? "Ignored by the engine (for example an automatic reply)" : "Not matched to any guest"}</span>
        ) : null}
      </summary>
      <pre className="cx-mailitem__body">{`From: ${m.from}\nTo: ${m.to}\nSubject: ${m.subject}\n\n${m.body}`}{m.error ? `\n\n[delivery error: ${m.error}]` : ""}</pre>
    </details>
  );
}
