import type { Metadata } from "next";
import "@/components/console/console.css";
import TrustChecks from "@/components/console/TrustChecks";
import PageHead from "@/components/console/PageHead";
import { Reveal, Stagger } from "@/components/motion/Reveal";

export const metadata: Metadata = { title: { absolute: "Trust | Basil & Brass Events" }, description: "What is guaranteed, where each guarantee is enforced, what is not claimed, and live checks against this server." };

const GUARANTEES: { g: string; where: string; how: string }[] = [
  { g: "Never over capacity", where: "Engine", how: "One seating function walks the priority list and seats a party only if it fits whole in what is left. The total can never pass the capacity. It is property-tested against an independent model." },
  { g: "At most two reminders", where: "Engine and database", how: "The planner never schedules a third. The database also refuses any reminder numbered outside 1 to 2, and refuses a duplicate of one already sent." },
  { g: "At most one clarifying question", where: "Engine and database", how: "The planner asks once. The database allows only one clarification per guest per event." },
  { g: "Nobody is emailed after declining", where: "Engine and database", how: "A decliner is flagged do-not-contact, the planner skips them, and a database trigger rejects any outgoing guest email to a flagged guest, even if the code were wrong." },
  { g: "One final email", where: "Engine and database", how: "The final headcount is a single message with a uniqueness rule in the database. A second attempt is refused, and late replies never change what was sent." },
  { g: "The caterer is never contacted", where: "Database and design", how: "No caterer address exists anywhere in the system. A database trigger refuses any outgoing mail to an address that is not a guest of that event or its host." },
  { g: "The decision log cannot be rewritten", where: "Database", how: "The audit trail, the readings of replies and the host's overrides are append-only: updates and deletes are rejected." },
];

const NOT: string[] = [
  "That Gemini always understands a reply. It can be wrong or unsure. That is why code double-checks it, doubt becomes a clarifying question, and every reading is shown on the Why this number panel.",
  "That email always arrives. A guest's mailbox, a spam filter or a bounce can stop a message. Bounces are flagged, but we cannot make a person read their mail.",
  "That a person's reply is true. We count what guests say. If someone says yes and does not come, we cannot know.",
  "Protection from a determined attacker. There is no login, by design, so the public link is guarded by rate limits, size limits and sandbox mode rather than by accounts.",
  "That the money-saved figure is a measurement. It is an estimate from the brief's own averages, with the working shown.",
  "Anything about mail you send from outside this system. We only see mail that reaches our mailbox or the reply API.",
];

export default function TrustPage() {
  return (
    <div className="cx-page">
      <PageHead eyebrow="Proof, not promises" title="Trust">A public page that checks itself. The panels below ask this server, right now, how it is and how it treats strangers. Whatever comes back is shown as it is.</PageHead>
      <TrustChecks />

      <Reveal><h2>What is guaranteed, and where</h2>
      <p className="cx-lede">A rule that lives only in code can be broken by a bug in code. The important ones live in the database as well.</p></Reveal>
      <Reveal className="cx-tablewrap">
        <table className="cx-table">
          <caption className="sr-only">Guarantees and where each is enforced</caption>
          <thead><tr><th scope="col">Guarantee</th><th scope="col">Enforced in</th><th scope="col">How</th></tr></thead>
          <tbody>{GUARANTEES.map((r) => <tr key={r.g}><th scope="row" style={{ whiteSpace: "nowrap", textAlign: "left" }}>{r.g}</th><td>{r.where}</td><td>{r.how}</td></tr>)}</tbody>
        </table>
      </Reveal>
      <p className="cx-small cx-muted">These rules have automated tests in the project (the engine properties, the database rules and the end-to-end API runs). This page does not display test results it cannot verify from here.</p>

      <Reveal><h2>What is not claimed</h2></Reveal>
      <Stagger as="ul" className="cx-prose">{NOT.map((n) => <li key={n.slice(0, 24)} style={{ marginBottom: 8 }}>{n}</li>)}</Stagger>
    </div>
  );
}
