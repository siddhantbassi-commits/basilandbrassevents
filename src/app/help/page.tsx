import type { Metadata } from "next";
import Link from "next/link";
import "@/components/console/console.css";
import PageHead from "@/components/console/PageHead";
import { Reveal, Stagger } from "@/components/motion/Reveal";
import { RsvpWindowDiagram } from "@/components/diagrams";

export const metadata: Metadata = { title: { absolute: "Help | Basil & Brass Events" }, description: "Plain answers: uploading a roster, what guests receive, how seats are decided, and what to do when something looks wrong." };

const FAQ: { q: string; a: React.ReactNode }[] = [
  { q: "How do I start an event?", a: <>Go to the <Link href="/green-room">Green Room</Link>, choose your roster (.xlsx), and read the result. If it says Ready, press Send invitations. If it lists problems, fix them in the spreadsheet and choose the file again. Nothing is sent until you press Send.</> },
  { q: "What must the spreadsheet contain?", a: <>Two sheets. <strong>Guests</strong> with the columns guest_id, name, email and vip. <strong>Event</strong> with one data row and the columns event_id, event_name, venue_capacity, host_email, reminder_gap_minutes and rsvp_window_minutes. The Green Room has a blank template to download and a sample you can try.</> },
  { q: "What does a guest receive?", a: <>One email with three questions: are you coming, are you bringing anyone, any dietary needs. If they do not answer, up to two reminders. If their answer is unclear, one clarifying question. At the close, a short note saying confirmed or waitlisted. They can simply reply to the email.</> },
  { q: "What if someone replies in Hindi, or mixes languages?", a: <>Replies are read by an AI model that handles mixed languages, with a plain rules list as a second opinion. If the two disagree or the reply is unclear, the guest gets the one clarifying question rather than a guess.</> },
  { q: "How are seats decided when there are more yeses than seats?", a: <>VIPs first, then everyone else in the order they gave their final answer. A party is seated only if the whole party fits. People who do not fit are told clearly that they are on the waitlist. On any guest, <em>Why this number</em> shows the exact reason.</> },
  { q: "A VIP has not replied. What happens?", a: <>They are not counted. When the window closes you get a separate escalation email about them. Before that, on the event page under Host controls, you can count them in with a number of seats and a reason (for example, confirmed by phone).</> },
  { q: "Can I end the window early, or call the event off?", a: <>Yes, both are under Host controls on the event page and both ask you to confirm. Closing early sends the one Final headcount email straight away. Cancelling stops all email for that event.</> },
  { q: "Who sends the headcount to the caterer?", a: <>You do. The system never contacts the caterer. The Caterer brief tab prepares a printable sheet, a CSV and a copy-ready text with the total and dietary counts, plus place cards and a simple table plan.</> },
  { q: "What is sandbox mode?", a: <>In sandbox mode nothing leaves the system. Every email is stored in the Mail Room instead, so you can try a whole event safely. Guests on reserved test addresses (like example.com) are always kept in the sandbox. The <Link href="/demo">sample show</Link> uses it.</> },
  { q: "A guest says they replied but nothing changed.", a: <>Check the event's Mail Room for the message. A reply that arrives after the window closed is stored and shown but never changes the headcount. Mail that cannot be matched to a guest is filtered under Unmatched or ignored. Automatic out-of-office replies are not counted as replies.</> },
  { q: "Keyboard shortcuts?", a: <>Press <span className="cx-kbd">Ctrl</span> or <span className="cx-kbd">Cmd</span> + <span className="cx-kbd">K</span> to jump anywhere, <span className="cx-kbd">?</span> for the list, and <span className="cx-kbd">g</span> then a letter to go to a page.</> },
  { q: "I am a developer. Is there an API?", a: <>Yes, and everything in the app uses it. See the <Link href="/api-docs">API page</Link> for copy-paste examples, and <Link href="/trust">Trust</Link> for what is guaranteed.</> },
];

export default function HelpPage() {
  return (
    <div className="cx-page">
      <PageHead eyebrow="Front of house" title="Help">Short, honest answers. If yours is missing, the <Link href="/ask">Ask page</Link> can look at your own events and answer questions about them.</PageHead>
      <div className="cx-helpgrid">
      <Reveal className="cx-helpgrid__diagram">
        <h2 style={{ marginTop: 0 }}>When do guests hear from us?</h2>
        <p className="cx-lede">One sweep of the clock is the whole RSVP window. Press Play to see the first email, the two reminders, and the close.</p>
        <RsvpWindowDiagram />
      </Reveal>
      <div className="cx-helpgrid__faq">
      <Reveal><h2 className="cx-helpgrid__h">Questions and answers</h2></Reveal>
      <Stagger className="cx-mail">
        {FAQ.map((f) => (
          <details key={f.q} className="cx-mailitem">
            <summary><span className="cx-mailitem__subject">{f.q}</span></summary>
            <div className="cx-prose" style={{ padding: "var(--s4)", borderTop: "1px dashed var(--line)" }}><p style={{ margin: 0 }}>{f.a}</p></div>
          </details>
        ))}
      </Stagger>
      </div>
      </div>
    </div>
  );
}
