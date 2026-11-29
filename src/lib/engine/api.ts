/**
 * ENGINE CONTRACT (owner: Agent A). Pure, deterministic TypeScript: no I/O, no clock reads, no randomness.
 * Every function takes `now` explicitly. This file is the stable import path ("@/lib/engine/api" or "@/lib/engine");
 * the implementations live in the files re-exported below. Other agents import only from here.
 *
 * Notes for callers (details in each implementation file):
 *  - foldGuest(run, guest, events, now): pass the CLOSING time as `now` when closing early ("close now"), so replies that
 *    arrive after the close are ignored (A9). Events after min(now, run.closesAt) never change the answer.
 *  - planDue: at most one send per guest per call; use clarifyAboutOf(state) to fill GuestEmailContext.clarifyAbout.
 *  - computeFinal resolves anyone still being asked a question at close (A3, A14, A15), so it is safe to call with states
 *    folded at any time up to close.
 */
export const notImplemented = (name: string): never => {
  throw new Error(`engine: ${name} is not implemented yet`);
};

// ---- roster
export { parseAndValidateRoster } from "./roster";

// ---- folding history into state
export { foldGuest, initialGuestState, clarifyAboutOf, classifyReading, dietaryKey } from "./fold";

// ---- planning what to send
export { planDue } from "./plan";

// ---- seating and the final result
export { computeOutcome, computeFinal, buildFinalEmail, parseFinalEmail } from "./outcome";
export type { ParsedFinalEmail } from "./outcome";
export { allocate } from "./allocate";
export type { Party } from "./allocate";

// ---- emails
export { renderGuestEmail, renderRosterProblemEmail } from "./emails";
export type { RenderedEmail, GuestEmailKind, GuestEmailContext } from "./emails";

// ---- reply addressing
export { makeReplyAddress, parseReplyToken } from "./token";

// ---- helpers other layers may want
export { formatIst, neutraliseCell } from "./util";
