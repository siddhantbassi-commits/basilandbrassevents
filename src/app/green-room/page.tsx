import type { Metadata } from "next";
import "@/components/console/console.css";
import RosterUpload from "@/components/console/RosterUpload";
import SheetsDiagram from "@/components/console/SheetsDiagram";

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

export default function GreenRoomPage() {
  return (
    <div className="cx-page">
      <p className="cx-eyebrow">Backstage</p>
      <h1>The Green Room</h1>
      <p className="cx-lede">Where an event begins. Bring your guest list, we check it in front of you, and only when you say so do the invitations go out.</p>
      <RosterUpload />

      <hr className="cx-rule" />
      <h2>What the file must contain</h2>
      <p className="cx-lede">One Excel workbook (.xlsx) with two sheets. If you would rather not start from a blank page, download the template above.</p>
      <div className="cx-panel cx-scroll-x"><SheetsDiagram /></div>

      <h2>The rules, in plain words</h2>
      <div className="cx-grid cx-grid--2">
        {RULES.map(([h, t], i) => (
          <div className="cx-panel cx-panel--tight" key={h}>
            <p className="cx-eyebrow" style={{ marginBottom: 4 }}>Rule {i + 1}</p>
            <h3 style={{ marginBottom: 6 }}>{h}</h3>
            <p className="cx-muted" style={{ margin: 0 }}>{t}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
