"use client";
import "./console.css";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Clock, Info, Mail, X, XCircle, Loader2 } from "lucide-react";
import type { GuestStatus } from "@/lib/types";
import { STATUS_LABEL } from "./fmt";

export function StatusChip({ status, extra }: { status: GuestStatus; extra?: string }) {
  const cls = status === "ATTENDING" ? "attending" : status === "DECLINED" ? "declined" : status === "WAITLISTED" ? "waitlisted" : "noreply";
  const Icon = status === "ATTENDING" ? CheckCircle2 : status === "DECLINED" ? XCircle : status === "WAITLISTED" ? Clock : Mail;
  return (
    <span className={`cx-chip cx-chip--${cls}`}>
      <Icon size={14} aria-hidden="true" />
      {STATUS_LABEL[status]}
      {extra ? <span className="cx-muted"> {extra}</span> : null}
    </span>
  );
}

export function Chip({ tone = "brass", icon, children }: { tone?: "brass" | "pending" | "danger" | "attending" | "waitlisted" | "noreply" | "declined"; icon?: ReactNode; children: ReactNode }) {
  return (
    <span className={`cx-chip cx-chip--${tone}`}>
      {icon}
      {children}
    </span>
  );
}

export function Notice({ tone = "info", title, children, role }: { tone?: "ok" | "warn" | "error" | "info"; title?: string; children?: ReactNode; role?: "status" | "alert" }) {
  const Icon = tone === "ok" ? CheckCircle2 : tone === "warn" ? AlertTriangle : tone === "error" ? XCircle : Info;
  return (
    <div className={`cx-note ${tone === "info" ? "" : `cx-note--${tone}`}`} role={role}>
      <Icon size={20} aria-hidden="true" />
      <div>
        {title ? <p><strong>{title}</strong></p> : null}
        {children}
      </div>
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="cx-row" role="status" style={{ gap: 8 }}>
      <Loader2 size={18} className="cx-spin" aria-hidden="true" />
      <span>{label ?? "Loading"}</span>
    </span>
  );
}

/** A polite live region plus a function to announce into it. Messages stay on screen so they are also readable. */
export function useAnnouncer() {
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const announce = useCallback((tone: "ok" | "error", text: string) => setMsg({ tone, text }), []);
  const clear = useCallback(() => setMsg(null), []);
  const region = (
    <div className="cx-live" role={msg?.tone === "error" ? "alert" : "status"} aria-live={msg?.tone === "error" ? "assertive" : "polite"} aria-atomic="true">
      {msg ? <Notice tone={msg.tone === "ok" ? "ok" : "error"}>{msg.text}</Notice> : null}
    </div>
  );
  return { announce, clear, region };
}

/** Native <dialog> wrapper: focus trap and Escape come from the platform. `variant` picks centred or right-hand drawer. */
export function Modal({ open, onClose, title, titleId, variant = "dialog", children, footer, subtitle }: {
  open: boolean; onClose: () => void; title: string; titleId: string; variant?: "dialog" | "drawer"; children: ReactNode; footer?: ReactNode; subtitle?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const lastFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      lastFocus.current = document.activeElement as HTMLElement | null;
      d.showModal();
    } else if (!open && d.open) {
      d.close();
    }
  }, [open]);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const onCancel = (e: Event) => { e.preventDefault(); onClose(); };
    const onNativeClose = () => { lastFocus.current?.focus?.(); };
    d.addEventListener("cancel", onCancel);
    d.addEventListener("close", onNativeClose);
    return () => { d.removeEventListener("cancel", onCancel); d.removeEventListener("close", onNativeClose); };
  }, [onClose]);
  const backdrop = (e: React.MouseEvent<HTMLDialogElement>) => { if (e.target === ref.current) onClose(); };
  if (variant === "drawer") {
    return (
      <dialog ref={ref} className="cx-drawer" aria-labelledby={titleId} onClick={backdrop}>
        <div className="cx-drawer__head">
          <div>
            <h2 id={titleId} style={{ margin: 0 }}>{title}</h2>
            {subtitle}
          </div>
          <button type="button" className="cx-btn cx-btn--ghost cx-btn--sm" onClick={onClose} aria-label="Close"><X size={18} aria-hidden="true" /> Close</button>
        </div>
        <div className="cx-drawer__body">{open ? children : null}</div>
      </dialog>
    );
  }
  return (
    <dialog ref={ref} className="cx-dialog" aria-labelledby={titleId} onClick={backdrop}>
      <div className="cx-dialog__body">
        <h2 id={titleId} style={{ marginTop: 0, fontSize: "1.5rem" }}>{title}</h2>
        {open ? children : null}
        {footer ? <div className="cx-dialog__foot">{footer}</div> : null}
      </div>
    </dialog>
  );
}

export function ConfirmDialog({ open, title, titleId, body, confirmLabel, danger, busy, onConfirm, onCancel }: {
  open: boolean; title: string; titleId: string; body: ReactNode; confirmLabel: string; danger?: boolean; busy?: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      titleId={titleId}
      footer={
        <>
          <button type="button" className="cx-btn cx-btn--ghost" onClick={onCancel} autoFocus>Keep things as they are</button>
          <button type="button" className={`cx-btn ${danger ? "cx-btn--danger" : "cx-btn--gold"}`} onClick={onConfirm} disabled={busy}>{busy ? "Working..." : confirmLabel}</button>
        </>
      }
    >
      {body}
    </Modal>
  );
}

/** Runs a callback every `ms` while the tab is visible. */
export function useInterval(fn: () => void, ms: number) {
  const saved = useRef(fn);
  useEffect(() => { saved.current = fn; });
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") saved.current(); }, ms);
    return () => clearInterval(t);
  }, [ms]);
}
