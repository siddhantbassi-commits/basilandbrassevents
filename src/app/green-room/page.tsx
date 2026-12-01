import type { Metadata } from "next";
import "@/components/console/console.css";
import RosterUpload from "@/components/console/RosterUpload";
import SheetsDiagram from "@/components/console/SheetsDiagram";
import PageHead from "@/components/console/PageHead";
import { Reveal, Stagger } from "@/components/motion/Reveal";

export const metadata: Metadata = { title: { absolute: "Green Room | Basil & Brass Events" }, description: "Upload a guest roster. It is checked first and nothing is sent until you say so." };

const RULES: [string, string][] = [
  ["Everyone is invited once.", "Every guest gets one email when you press Send: are you coming, are you bringing anyone, any dietary needs."],
  ["Two reminders, at most.", "Anyone who has not answered gets a reminder after each gap, never more than two, and never after the window closes."],
  ["A no is a no.", "Anyone who declines, or asks to be left alone, is never emailed again, except for the closing notice if they change their mind and say yes."],
  ["One question, once.", "A \"maybe\" or an unclear reply gets one clarifying email. If it is still unclear after that, they are counted as not attending."],
  ["Plus-ones take seats.", "Capacity covers guests and their plus-ones. It is never exceeded, and a party is never split."],
  ["VIPs first.", "If there are more yeses than seats, VIPs are seated first, then everyone else in the order they replied. Whoever does not fit is told clearly they are on the waitlist."],
  ["A silent VIP is not counted.", "But you hear about it straight away, in a separate email, when the window closes. You can also count them in by hand before then."],
  ["One final email.", "When the window closes you get one email, \"Final headcount\", with one line per guest, the total including plus-ones, and a count of each dietary need."],
  ["The caterer is never contacted.", "Basil & Brass Events only talks to guests and to you. A print-ready brief is yours to send."],
  ["A bad file stops everything.", "If the roster has a problem you are told exactly where, and nothing goes to any guest."],
];

const DETAIL_COLUMNS: [string, string][] = [
  ["event_date_time", "When it happens, in India time. An Excel date, 2026-12-12 19:30, 2026-12-12T19:30, or text like 12 Dec 2026 7:30 pm. A date with no time becomes an all-day entry. event_date, date_time and starts_at also work."],
  ["duration_minutes", "How long it lasts, 15 to 1440. Left blank, 180 (three hours) is used."],
  ["venue_name", "Up to 120 characters."],
  ["venue_address", "Up to 240 characters."],
  ["dress_code", "Up to 80 characters."],
  ["notes", "One line for guests, up to 500 characters."],
];

export default function GreenRoomPage() {
  return (
    <div className="cx-page">
      <PageHead eyebrow="Backstage" title="The Green Room">Where an event begins. Bring your guest list, we check it in front of you, and only when you say so do the invitations go out.</PageHead>
      <Reveal delay={120}><RosterUpload /></Reveal>

      <hr className="cx-rule" />
      <div className="cx-twocol">
      <Reveal>
        <h2 style={{ marginTop: 0 }}>What the file must contain</h2>
        <p className="cx-lede">One Excel workbook (.xlsx) with two sheets. If you would rather not start from a blank page, download the template above.</p>
        <div className="cx-panel cx-scroll-x"><SheetsDiagram /></div>
      </Reveal>

      <Reveal>
        <h2 style={{ marginTop: 0 }}>Optional: when and where</h2>
        <p className="cx-lede">Add any of these columns to the Event sheet and the details appear in the guest emails, on each guest&apos;s RSVP page, in a calendar invite (attached to the confirmation email) and on the caterer brief. Leave them out and nothing changes. A value that cannot be read is skipped with a warning, never a refusal.</p>
        <div className="cx-panel" data-testid="detail-columns">
          <ul style={{ margin: 0, paddingLeft: 20 }}>
            {DETAIL_COLUMNS.map(([c, t]) => <li key={c} style={{ marginBottom: 6 }}><code className="cx-mono">{c}</code>: {t}</li>)}
          </ul>
          <p style={{ margin: "var(--s3) 0 0" }}><a href="/BasilBrass_Input_Template_with_details.xlsx" download>Download the template with event details filled in</a></p>
        </div>
      </Reveal>
      </div>

      <Reveal><h2>The rules, in plain words</h2></Reveal>
      <Stagger className="cx-grid cx-grid--3w">
        {RULES.map(([h, t], i) => (
          <div className="cx-panel cx-panel--tight" key={h}>
            <p className="cx-eyebrow" style={{ marginBottom: 4 }}>Rule {i + 1}</p>
            <h3 style={{ marginBottom: 6 }}>{h}</h3>
            <p className="cx-muted" style={{ margin: 0 }}>{t}</p>
          </div>
        ))}
      </Stagger>
    </div>
  );
}
