import type { Metadata } from "next";
import { getRsvpState, type RsvpStateResult } from "@/lib/app/service";
import Logo from "@/components/shell/Logo";
import RsvpForm from "@/components/rsvp/RsvpForm";
import RsvpDetails from "@/components/rsvp/RsvpDetails";
import RsvpNotice, { type NoticeKind } from "@/components/rsvp/RsvpNotice";
import { firstNameOf } from "@/components/rsvp/copy";
import "@/components/rsvp/rsvp.css";

export const dynamic = "force-dynamic";

// A guest's private link: never indexed, never followed, and never leaked to another site as a referrer.
export const metadata: Metadata = {
  title: { absolute: "Your RSVP | Basil & Brass Events" },
  description: "Answer in under a minute.",
  robots: { index: false, follow: false, nocache: true, noarchive: true, nosnippet: true, noimageindex: true },
  referrer: "no-referrer",
};

export default async function GuestRsvpPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let state: RsvpStateResult | null = null;
  try {
    state = await getRsvpState(token);
  } catch {
    state = null; // database down: a friendly page, never a stack trace
  }

  const first = state?.guestName ? firstNameOf(state.guestName) : "";
  let body: React.ReactNode;
  let kind: NoticeKind | null = null;
  if (!state) kind = "error";
  else if (state.state === "invalid" || state.state === "unavailable") kind = state.state;
  else if (state.state === "closed" || state.state === "cancelled") kind = state.state;

  if (state && kind === null && state.state === "open") {
    body = <RsvpForm token={token} closesAtLabel={state.closesAtLabel ?? ""} initial={state.currentAnswer} />;
  } else {
    const message = !state ? "Please try again in a minute, or just reply to the email you received." : state.lateMessage ?? state.message;
    body = <RsvpNotice kind={kind ?? "error"} message={message} />;
  }
  const ev = state && (state.state === "open" || state.state === "closed" || state.state === "cancelled") && state.eventName ? state : null;

  return (
    <div className="rv-page">
      <header className="rv-head">
        <p className="rv-brand"><Logo size={26} /> <span>Basil &amp; Brass Events</span></p>
        {ev ? (
          <>
            <h1 className="rv-title">{ev.eventName}</h1>
            {ev.state === "open" ? (
              <p className="rv-greet">
                {first ? `Hello ${first}, ` : "Hello, "}we would love to know if you can join us.
                <span className="rv-closes"> Please answer by <strong>{ev.closesAtLabel}</strong>.</span>
              </p>
            ) : null}
          </>
        ) : <h1 className="sr-only">Your RSVP</h1>}
      </header>
      {state?.detailLines && state.detailLines.length > 0 ? <RsvpDetails lines={state.detailLines} {...(state.calendarUrl ? { calendarUrl: state.calendarUrl } : {})} /> : null}
      <main className="rv-main" id="rsvp">{body}</main>
      <footer className="rv-foot">Prefer email? Just reply to the message you received.</footer>
    </div>
  );
}
