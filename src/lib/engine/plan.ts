/**
 * planDue: what to send now, and whether the run must close.
 *
 * Rules (docs/CONTRACTS.md, A7 and the brief):
 *  - Nothing at or after closesAt. Nothing, ever, to a guest who declined or opted out (doNotContact).
 *  - INITIAL (seq 1) to a guest who has not been contacted and has not written.
 *  - REMINDER k (seq k, at most 2) when now >= startedAt + k * gap, only to a guest with NO reply of any kind (an auto-reply
 *    is not a reply) who has not bounced. A guest being asked a clarifying question is not "no reply".
 *    Catch-up: if a late tick finds both reminders overdue, ONE reminder goes out, numbered by the latest slot due (so a
 *    guest is never sent two reminders back to back, and two ticks at the same instant cannot double up). foldGuest reports
 *    remindersSent as the highest reminder number sent, so a skipped slot is never sent later.
 *  - CLARIFY (seq 1) to a guest whose reply was unclear or vague and who has not been asked yet. Only one, ever.
 *  - At most one send per guest per plan, and only one reminder at a time even when a late tick finds both overdue.
 * The plan depends only on the states, so planning twice gives the same plan, and a send already recorded in the state
 * (the store folds SENT events into it) is never planned again.
 */
import type { DuePlan, GuestRecord, GuestState, PlannedSend, RunConfig } from "../types";
import { initialGuestState } from "./fold";

export const MAX_REMINDERS = 2;
export const MAX_CLARIFICATIONS = 1;

/** The highest reminder number (0, 1 or 2) whose due time startedAt + k * gap has passed. */
export function latestReminderSlot(startedAt: number, gapMs: number, now: number): number {
  let slot = 0;
  for (let k = 1; k <= MAX_REMINDERS; k++) if (now >= startedAt + k * gapMs) slot = k;
  return slot;
}

export function planDue(
  run: RunConfig, guests: GuestRecord[], states: Record<string, GuestState>, now: number,
): DuePlan {
  const shouldClose = now >= run.closesAt;
  if (shouldClose) return { sends: [], shouldClose };

  const gap = Math.max(0, run.reminderGapMs);
  const sends: PlannedSend[] = [];
  const ordered = guests.map((g, i) => ({ g, i })).sort((a, b) => a.g.idx - b.g.idx || a.i - b.i);

  for (const { g } of ordered) {
    const st = states[g.guestId] ?? initialGuestState(g.guestId);
    if (st.doNotContact) continue;

    if (!st.initialSent && !st.everReplied && st.phase === "NOT_CONTACTED") {
      sends.push({ guestId: g.guestId, kind: "INITIAL", seq: 1 });
      continue;
    }
    if (st.phase === "CLARIFYING") {
      if (st.clarificationsSent < MAX_CLARIFICATIONS) sends.push({ guestId: g.guestId, kind: "CLARIFY", seq: 1 });
      continue;
    }
    if (st.phase === "AWAITING" && st.initialSent && !st.everReplied && !st.bounced && st.remindersSent < MAX_REMINDERS) {
      const slot = latestReminderSlot(run.startedAt, gap, now);
      if (slot > st.remindersSent) sends.push({ guestId: g.guestId, kind: "REMINDER", seq: slot });
    }
  }
  return { sends, shouldClose };
}
