"use client";
import { forwardRef } from "react";
import { Check, Crown, Hourglass, MailX, X as XIcon, ScrollText, UserCheck } from "lucide-react";
import type { GuestRow } from "@/lib/types";
import { formatIst } from "@/lib/engine/client";
import { DietIcon } from "./DietIcon";
import { STATUS, initials } from "./labels";

const ICON = { ATTENDING: Check, DECLINED: XIcon, WAITLISTED: Hourglass, NO_REPLY: MailX } as const;

export interface PopoverProps {
  row: GuestRow | null;
  /** For a held seat: the silent VIP it is held for. */
  heldFor?: GuestRow | null;
  slot: number;
  partySize: number;
  chairLabel: string;
  style: React.CSSProperties;
  onWhy: (guestId: string) => void;
  onClose: () => void;
  /** Event-night check-in (closed runs): how much of this party is at the door. */
  here?: { arrived: number; seats: number } | null;
  pinned: boolean;
  onEnter: () => void;
  onLeave: () => void;
}

/** The guest's full row: reason, requested seats, dietary, when they decided, and the way into "Why this number". */
const GuestPopover = forwardRef<HTMLDivElement, PopoverProps>(function GuestPopover({ row, heldFor, slot, partySize, chairLabel, style, onWhy, onClose, pinned, onEnter, onLeave, here }, ref) {
  const subject = row ?? heldFor ?? null;
  if (!subject) return null;
  const st = STATUS[subject.status];
  const Ic = ICON[subject.status];
  const held = !row && !!heldFor;
  return (
    <div ref={ref} role="dialog" aria-label={`Details: ${subject.name}`} className="stg-pop" style={style} data-testid="stage-popover" onPointerEnter={onEnter} onPointerLeave={onLeave}>
      <div className="stg-pop-head">
        <span className="stg-pop-badge" style={{ borderColor: st.ring }}>{initials(subject.name)}</span>
        <div className="stg-pop-who">
          <strong>{subject.name}</strong>
          <span className="stg-pop-status" style={{ color: st.ink }}>
            <Ic size={13} strokeWidth={3} aria-hidden="true" /> {held ? "Has not replied" : st.word}
            {subject.status === "WAITLISTED" && subject.waitlistPosition ? ` #${subject.waitlistPosition}` : ""}
          </span>
        </div>
        {subject.vip && <span className="stg-pop-vip"><Crown size={13} aria-hidden="true" /> VIP</span>}
        {pinned && (
          <button type="button" className="stg-pop-x" onClick={onClose} aria-label="Close details">
            <XIcon size={16} aria-hidden="true" />
          </button>
        )}
      </div>
      <dl className="stg-pop-dl">
        <div><dt>Chair</dt><dd>{chairLabel}{slot > 0 ? `, plus-one ${slot} of ${partySize - 1}` : ""}</dd></div>
        {held ? (
          <div><dt>Held</dt><dd>One seat is held while the window is open. If they stay silent at close you get an ESCALATION email and the seat is released.</dd></div>
        ) : (
          <>
            <div><dt>Seats</dt><dd>{subject.status === "ATTENDING" ? `${subject.seats} held` : "0 held"}{subject.requestedSeats !== subject.seats ? `, ${subject.requestedSeats} requested` : ""}</dd></div>
            {here && (
              <div data-testid="stage-pop-here"><dt>Door</dt><dd className="stg-pop-here"><UserCheck size={13} aria-hidden="true" /> {here.arrived}/{here.seats} here</dd></div>
            )}
            <div>
              <dt>Dietary</dt>
              <dd>
                {subject.dietary.length === 0 ? "None stated" : (
                  <span className="stg-pop-chips">
                    {subject.dietary.map((d, i) => (
                      <span key={d.label + i} className="stg-chip"><DietIcon label={d.label} size={13} /> {d.label === "other" && d.note ? d.note : d.label}{d.count > 1 ? ` ×${d.count}` : ""}</span>
                    ))}
                  </span>
                )}
              </dd>
            </div>
            <div><dt>Decided</dt><dd>{subject.decidedAt ? formatIst(subject.decidedAt) : "Not yet"}</dd></div>
            <div><dt>Reason</dt><dd>{subject.reason}</dd></div>
          </>
        )}
      </dl>
      <button type="button" className="stg-pop-why" data-why onClick={() => onWhy(subject.guestId)}>
        <ScrollText size={15} aria-hidden="true" /> Why this number
      </button>
    </div>
  );
});
export default GuestPopover;
