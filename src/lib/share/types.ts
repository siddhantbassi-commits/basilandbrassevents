/** The shape of the read-only client view. Browser-safe: types only. Nothing in here can identify a guest by email or id. */
import type { GuestStatus, RunPhase } from "../types";

export interface ShareGuest {
  /** Opaque and stable for this run (a short hash). Not the roster guest id and not in roster order. */
  id: string;
  /** "Meera I." (first name plus last initial). Never an email address. */
  name: string;
  status: GuestStatus;
  /** Seats actually held (guest plus plus-ones); 0 unless attending. */
  seats: number;
  vip: boolean;
  /** Canonical dietary labels only (no free text). */
  dietary: string[];
  /** 1-based, waitlisted guests only. */
  waitlistPosition?: number;
  /** The size of a waitlisted party. */
  partySize?: number;
}

export interface ShareView {
  eventName: string;
  eventId: string;
  phase: RunPhase;
  startedAt: number;
  closesAt: number;
  closedAt: number | null;
  /** The run's own clock (differs from real time only under the demo clock). */
  now: number;
  clockSpeed: number;
  /** Real seconds until the window closes (0 once it has). */
  secondsRemaining: number;
  /** When the server built this view (real time): the "Last updated" line. */
  generatedAt: number;
  capacity: number;
  totalHeadcount: number;
  seatsFree: number;
  projectedMin: number;
  projectedMax: number;
  /** Seated guests first (in seating order), then the waitlist, then everyone else in an opaque order. */
  guests: ShareGuest[];
}
