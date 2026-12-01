import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRight, Ban, Check, ClipboardList, DoorOpen, FileSpreadsheet, FileText, Link2, LockKeyhole, MailCheck, MessageSquareText, Presentation, SearchCheck, Share2, SlidersHorizontal } from "lucide-react";
import Tabs from "@/components/motion/Tabs";
import { RsvpWindowDiagram, SeatRuleDiagram } from "@/components/diagrams";
import Beats from "./Beats";
import styles from "./landing.module.css";

/**
 * The long explanatory copy of the landing page, folded into one tabbed block. Every panel is rendered into the page (inactive ones are
 * `hidden`, which search engines and screen-reader "read all" still see), so nothing here is lost, it is simply one click away.
 * Every sentence below restates docs/CONTRACTS.md and the README; nothing is added.
 */
function Cards({ items }: { items: { icon: ReactNode; title: string; text: string }[] }) {
  return (
    <ul className={styles.cards}>
      {items.map((c) => (
        <li key={c.title} className={styles.infoCard}>
          <span className={styles.infoIcon} aria-hidden="true">{c.icon}</span>
          <h3>{c.title}</h3>
          <p>{c.text}</p>
        </li>
      ))}
    </ul>
  );
}

const RULES: [string, string][] = [
  ["Everyone is invited once.", "Every guest gets one first email: are you coming, are you bringing anyone, any dietary needs."],
  ["Two reminders, at most.", "Only to guests who have not replied at all, after each gap, and never after the window closes."],
  ["A no is a no.", "Anyone who declines, or asks to be left alone, is never emailed again."],
  ["One question, once.", "A maybe or an unclear reply gets one clarifying email. Still unclear after that means not attending."],
  ["Plus-ones take seats.", "Capacity covers guests and plus-ones, is never exceeded, and a party is never split."],
  ["VIPs first.", "Over capacity, VIPs are seated first, then everyone else in the order they gave their final answer. The rest are told they are waitlisted."],
  ["A silent VIP is not counted.", "The host is told straight away, in a separate email, when the window closes."],
  ["One final email.", "Subject [EV-01] Final headcount: a line per guest, the total with plus-ones, a count of each dietary need."],
];

export default function DetailTabs() {
  return (
    <Tabs
      label="How Basil & Brass Events works"
      className={styles.detailTabs}
      tabs={[
        {
          id: "how",
          label: "How it works",
          panel: (
            <div className={styles.panelBody}>
              <p className={styles.panelLede}>Four beats, from invitation to curtain call. Each is fixed by rules you can read, and every guest&apos;s seat can be explained in their own words.</p>
              <Beats />
            </div>
          ),
        },
        {
          id: "rules",
          label: "The rules",
          panel: (
            <div className={styles.panelBody}>
              <p className={styles.panelLede}>Who gets a seat, and when we nudge. Drag the slider to change the room and watch the seating rule run again.</p>
              <div className={styles.twoUp}>
                <SeatRuleDiagram compact />
                <RsvpWindowDiagram compact />
              </div>
              <ol className={styles.ruleList}>
                {RULES.map(([h, t], i) => (
                  <li key={h}><span className={styles.ruleN} aria-hidden="true">{i + 1}</span><div><strong>{h}</strong> <span>{t}</span></div></li>
                ))}
              </ol>
              <p className={styles.panelMore}><Link href="/how-it-works" className={styles.inlineLink}>All fifteen interpretations, written for a host <ArrowRight size={15} aria-hidden="true" /></Link></p>
            </div>
          ),
        },
        {
          id: "hosts",
          label: "For hosts",
          panel: (
            <div className={styles.panelBody}>
              <Cards items={[
                { icon: <FileSpreadsheet size={20} />, title: "Upload one Excel file", text: "A Guests sheet and an Event sheet. It is checked in front of you first, every problem reported at once with its sheet, row and column, and nothing is sent until you say so." },
                { icon: <Presentation size={20} />, title: "Watch the Stage", text: "Each event has a seat map: one chair for every seat of the venue, a card on each occupied chair, and waitlisted parties waiting in the wings." },
                { icon: <SearchCheck size={20} />, title: "Every seat explained", text: "Open any guest for Why this number: their own words, what was understood, and the rule that decided their status." },
                { icon: <SlidersHorizontal size={20} />, title: "Host controls", text: "Close the window early, cancel a run, or count a silent VIP in by hand. A seat count and a reason are required, and both are written to the audit log." },
                { icon: <MailCheck size={20} />, title: "One final email", text: "When the window closes you get Final headcount, plus a separate ESCALATION for each VIP who never replied." },
                { icon: <ClipboardList size={20} />, title: "A caterer brief", text: "A print-ready brief you can copy or print and send yourself. Nut and shellfish allergies are singled out." },
                { icon: <DoorOpen size={20} />, title: "On the night", text: "Once the window has closed, tick guests off as they arrive. Counting people through the door never changes seating, the headcount or any email." },
                { icon: <Share2 size={20} />, title: "A read-only client view", text: "Make a link for your client. It shows first names and seat status only: no email addresses, no messages, no host details." },
              ]} />
            </div>
          ),
        },
        {
          id: "guests",
          label: "For guests",
          panel: (
            <div className={styles.panelBody}>
              <Cards items={[
                { icon: <MessageSquareText size={20} />, title: "Reply in your own words", text: "Answer the email in plain English, Hinglish or Hindi. A reader turns it into facts: coming or not, how many extra seats, dietary needs." },
                { icon: <Link2 size={20} />, title: "Or use a personal link", text: "Each invitation carries a signed link to a page with no login: yes, no or Not sure yet, how many are coming too, dietary needs, and a way to stop further email." },
                { icon: <FileText size={20} />, title: "Chased gently", text: "A guest who is silent gets a reminder after the gap, two at most, and none once the window has closed." },
                { icon: <SearchCheck size={20} />, title: "One question, once", text: "A maybe or an unclear reply gets a single clarifying email. If it is still unclear, the guest is counted as not attending." },
                { icon: <Check size={20} />, title: "Told at the close", text: "Guests hear confirmed or waitlisted when the window closes, and not before. There are no thank-you emails." },
                { icon: <Ban size={20} />, title: "A no is a no", text: "Anyone who declines, or asks to be left alone, is not emailed again." },
              ]} />
            </div>
          ),
        },
        {
          id: "never",
          label: "What it never does",
          panel: (
            <div className={styles.panelBody}>
              <ul className={styles.neverList}>
                <li><Ban size={18} aria-hidden="true" /><div><strong>Never contacts the caterer.</strong> No caterer address exists anywhere in the system, and the database refuses mail to anyone who is not a guest of the event or its host.</div></li>
                <li><Ban size={18} aria-hidden="true" /><div><strong>Never goes over capacity.</strong> A party is seated only if the whole party fits, and a party is never split.</div></li>
                <li><Ban size={18} aria-hidden="true" /><div><strong>Never sends a third reminder</strong> or a second clarifying question. The planner will not schedule them and the database refuses them.</div></li>
                <li><Ban size={18} aria-hidden="true" /><div><strong>Never emails a guest who declined</strong> or asked to be left alone, bar the closing notice if they change their mind and say yes.</div></li>
                <li><Ban size={18} aria-hidden="true" /><div><strong>Never sends the final headcount twice.</strong> A reply after the close is stored and shown, but never changes what was sent.</div></li>
                <li><LockKeyhole size={18} aria-hidden="true" /><div><strong>Never lets the AI decide a seat.</strong> Gemini reads one reply at a time and returns data, a rules list checks it, and when they disagree the reply is treated as unclear. Code decides.</div></li>
              </ul>
              <p className={styles.panelMore}><Link href="/trust" className={styles.inlineLink}>What is guaranteed, and plainly what is not <ArrowRight size={15} aria-hidden="true" /></Link></p>
            </div>
          ),
        },
      ]}
    />
  );
}
