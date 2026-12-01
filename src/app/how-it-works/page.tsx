import type { Metadata } from "next";
import "@/components/console/console.css";
import HowItWorksMap from "@/components/console/HowItWorksMap";
import PageHead from "@/components/console/PageHead";
import { Reveal, Stagger } from "@/components/motion/Reveal";
import ExplainerTabs from "@/components/diagrams/ExplainerTabs";

export const metadata: Metadata = { title: { absolute: "How it works | Basil & Brass Events" }, description: "The whole system as a map, and the fifteen rules written for a host." };

const STAGES: [string, string][] = [
  ["Trigger", "A roster is uploaded, a guest replies, or the clock says a reminder or the close is due."],
  ["Input", "The roster file, the reply text (treated as untrusted), and the tick that wakes the system."],
  ["Context", "The event's settings, the written rules, and the full history of that event's mail and decisions."],
  ["Processing", "Plain code: validate the file, match each reply to its guest, clean the text. The database enforces the hard limits."],
  ["AI", "Gemini reads one reply at a time and returns data. A rules list checks it. They disagree? Then it is unclear."],
  ["Output", "Code seats people and decides every email. The host gets one final email. Everything is on record."],
];

const RULES: [string, string, string][] = [
  ["A1", "Every email says which event it is about.", "Subjects always start with the event id, like [EV-01]. The final email is [EV-01] Final headcount, and a silent VIP gets [EV-01] ESCALATION [G004]."],
  ["A2", "The number is seats, not guests.", "In the final email the number after a guest's status is their seats: the guest plus anyone they bring. Declined, waitlisted and no-reply guests always show 0."],
  ["A3", "Unclear and opted out both read as declined.", "In the final email, someone still unclear after our one question, or who asked to be left alone, shows as DECLINED with 0. The true reason is kept and shown on screen."],
  ["A4", "How seats are given out.", "VIPs first. Then everyone else in the order they gave their final answer. A party is seated only if the whole party fits; if not, they wait, and the next smaller party may still fit. A party is never split."],
  ["A5", "Order means the final answer.", "If someone said maybe and later said yes, their place in the queue starts from the later yes."],
  ["A6", "Seats are provisional until the close.", "While the window is open the numbers can move. They freeze at the close, and guests are told confirmed or waitlisted only then. There are no thank-you emails."],
  ["A7", "Reminders.", "Reminder 1 goes one gap after the start, reminder 2 after two gaps, only to people who have not replied at all, and never after the window closes. Someone we are waiting on for a clarification gets no reminder."],
  ["A8", "Dietary counts are per person.", "\"I'm vegetarian, my wife is vegan\" gives one vegetarian and one vegan. Only seated people are counted."],
  ["A9", "Late replies change nothing.", "A reply after the close is stored and shown, but the final email never changes and is never sent twice."],
  ["A10", "A decliner can change their mind.", "If someone who declined writes again inside the window, we read it again and count it. We still never email a decliner."],
  ["A11", "Out-of-office is not a reply.", "Automatic replies are ignored. A bounce is flagged, that guest gets no reminders, and their status stays no reply."],
  ["A12", "Upload the same event twice and you get two runs.", "Each upload is its own run with its own reply address. They never mix."],
  ["A13", "The window closes exactly on time.", "The final email goes out at the closing moment, or sooner if you close the window yourself."],
  ["A14", "A silent VIP is escalated. An unclear VIP is not.", "A VIP who never replied gets you an escalation email. A VIP whose answer stayed unclear is counted as not attending, and you are not escalated."],
  ["A15", "Yes, but how many extras?", "If a guest says yes and the number of extras stays unclear after our one question, they are seated alone (one seat) and flagged for you. More than six extras is treated as unclear."],
];

export default function HowItWorksPage() {
  const steps = (
    <ol className="cx-prose" style={{ paddingLeft: "1.3em" }}>
      {STAGES.map(([h, t]) => <li key={h} style={{ marginBottom: 8 }}><strong>{h}.</strong> {t}</li>)}
    </ol>
  );
  return (
    <div className="cx-page">
      <PageHead eyebrow="Behind the curtain" title="How it works">The whole system on one map. Stages run left to right, and each row is who does the work. Where a person must look before anything happens, there is a gold diamond. Press Play to watch a reply travel through it.</PageHead>
      <Reveal delay={100}><HowItWorksMap /></Reveal>

      <Reveal>
        <h2 id="rules-in-motion">Two rules, in motion</h2>
        <p className="cx-lede">The two rules guests feel most: who gets a seat, and when we nudge. Both play out below, and the seating one runs the real rule as you change the room.</p>
      </Reveal>
      <Reveal><ExplainerTabs steps={steps} /></Reveal>

      <Reveal><h2>The rules, in plain words</h2>
      <p className="cx-lede">Fifteen choices were made where the brief was silent. Here they are as a host would want to read them.</p></Reveal>
      <Stagger className="cx-grid cx-grid--3w">
        {RULES.map(([code, h, t]) => (
          <article key={code} className="cx-panel cx-panel--tight">
            <p className="cx-eyebrow" style={{ marginBottom: 4 }}>{code}</p>
            <h3 style={{ fontSize: "1.2rem", marginBottom: 6 }}>{h}</h3>
            <p className="cx-muted" style={{ margin: 0 }}>{t}</p>
          </article>
        ))}
      </Stagger>
    </div>
  );
}
