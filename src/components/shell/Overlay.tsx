"use client";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import styles from "./shell.module.css";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Accessible modal: portal, focus moves in, Tab is trapped, Escape and the backdrop close it, focus returns to where it was.
 * `side="right"` makes a drawer, `"center"` a dialog.
 */
export default function Overlay({
  open,
  onClose,
  label,
  children,
  side = "center",
  initialFocus,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  label: string;
  children: ReactNode;
  side?: "center" | "right" | "top";
  initialFocus?: RefObject<HTMLElement | null>;
  wide?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  // Closing is a short fade-and-sink (160ms) before the node leaves; the dialog is already inert and focus already returned.
  const [closing, setClosing] = useState(false);
  const wasOpen = useRef(false);
  const closeRef = useRef(onClose);
  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      setClosing(false);
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    setClosing(true);
    const t = setTimeout(() => setClosing(false), 170);
    return () => clearTimeout(t);
  }, [open]);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const t = setTimeout(() => {
      const target = initialFocus?.current ?? panelRef.current?.querySelector<HTMLElement>(FOCUSABLE) ?? panelRef.current;
      target?.focus();
    }, 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab" || !panelRef.current) return;
      const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (items.length === 0) {
        e.preventDefault();
        panelRef.current.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !panelRef.current.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !panelRef.current.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      clearTimeout(t);
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = prevOverflow;
      if (before && document.contains(before)) before.focus();
    };
  }, [open, initialFocus]);

  if ((!open && !closing) || typeof document === "undefined") return null;
  return createPortal(
    <div className={`${styles.overlay} ${styles[`overlay_${side}`]}`} data-testid="overlay" data-state={open ? "open" : "closing"} inert={!open}>
      <div className={styles.backdrop} onClick={() => closeRef.current()} aria-hidden="true" />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} className={`${styles.panel} ${wide ? styles.panelWide : ""}`}>
        {children}
      </div>
    </div>,
    document.body,
  );
}
