import { CalendarX2, CircleAlert, Clock, Link2Off } from "lucide-react";

export type NoticeKind = "closed" | "cancelled" | "invalid" | "unavailable" | "error";

const ICON = { closed: Clock, cancelled: CalendarX2, invalid: Link2Off, unavailable: Link2Off, error: CircleAlert } as const;
const TITLE: Record<NoticeKind, string> = {
  closed: "The RSVP window has closed",
  cancelled: "This event has been cancelled",
  invalid: "This link is not working",
  unavailable: "Online answers are not switched on",
  error: "We could not load this page",
};

/** A friendly, themed full-card message for every state where there is no form to show. */
export default function RsvpNotice({ kind, message }: { kind: NoticeKind; message?: string }) {
  const Icon = ICON[kind];
  return (
    <section className="rv-panel rv-notice" aria-labelledby="rv-notice-title" role={kind === "error" ? "alert" : "status"}>
      <span className="rv-notice__icon" aria-hidden="true"><Icon size={28} strokeWidth={1.75} /></span>
      <h2 id="rv-notice-title" className="rv-h2">{TITLE[kind]}</h2>
      {message ? <p className="rv-notice__text">{message}</p> : null}
      <p className="rv-muted">You can always answer by email instead: just reply to the message you received.</p>
    </section>
  );
}
