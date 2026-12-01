import type { Metadata } from "next";
import Link from "next/link";
import "@/components/console/console.css";
import PageHead from "@/components/console/PageHead";
import { Reveal } from "@/components/motion/Reveal";

export const metadata: Metadata = { title: { absolute: "Privacy | Basil & Brass Events" }, description: "What data Basil & Brass Events keeps, who sees it, and what is sent to the AI model." };

export default function PrivacyPage() {
  return (
    <div className="cx-page cx-prose">
      <PageHead eyebrow="Plain words" title="Privacy">Basil &amp; Brass Events is a tool for running one event&apos;s RSVPs. It holds only what that job needs, and it uses it for nothing else.</PageHead>

      <div className="cx-prosegrid">
      <Reveal>
      <h2>What we keep</h2>
      <ul>
        <li><strong>The roster you upload:</strong> guest ids, names, email addresses, the VIP flag, and the event&apos;s name, capacity, host email and timings.</li>
        <li><strong>Every email in and out,</strong> word for word, so the Mail Room can show exactly what was said.</li>
        <li><strong>What was understood from each reply</strong> (coming or not, seats, dietary needs, confidence) and a log of decisions, including anything the host did by hand and why.</li>
        <li><strong>A hashed network key</strong> for rate limits: a one-way scramble of the sender&apos;s address, never the address itself.</li>
      </ul>
      </Reveal>

      <Reveal>
      <h2>What goes to the AI model</h2>
      <p>Each guest&apos;s reply is sent to Google&apos;s Gemini model so it can be turned into data (coming or not, how many seats, dietary needs). Each reply is sent on its own, as text only, with one line saying whether we had already asked a clarifying question. The guest&apos;s name and address, other guests, the host and the roster are not sent with it. When you use the Ask page, your question and a short, read-only summary of the events you ask about are sent in the same way. If the model is unavailable, a plain rules list reads the reply on this server instead.</p>
      </Reveal>

      <Reveal>
      <h2>Who sees it</h2>
      <p>There are no accounts. Anyone who has the link to an event can open its pages, so treat event links like private links and share them accordingly. We do not sell, share or reuse guest data for anything but the event it was uploaded for, and we do not email anyone except the guests of an event and its host. We never contact a caterer.</p>
      </Reveal>

      <Reveal>
      <h2>Email</h2>
      <p>Every guest email says who it is from and why, and replying to ask not to be contacted is honoured at once and recorded. In sandbox mode no email leaves the system at all.</p>
      </Reveal>

      <Reveal>
      <h2>Safety limits</h2>
      <p>Uploads and replies are rate-limited, files are limited in size, and spreadsheet cells that look like formulas are neutralised. See <Link href="/trust">Trust</Link> for what is guaranteed, and for what is not.</p>
      </Reveal>

      <Reveal>
      <h2>Deleting data</h2>
      <p>This is a demonstration-scale service and it has no self-service delete button yet. If you uploaded a real guest list and want it removed, ask the person who runs this deployment; the data lives in one database and can be deleted by event.</p>
      <p className="cx-muted cx-small">Questions? Start with <Link href="/help">Help</Link>.</p>
      </Reveal>
      </div>
    </div>
  );
}
