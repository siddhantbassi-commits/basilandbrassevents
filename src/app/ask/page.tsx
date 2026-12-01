import type { Metadata } from "next";
import "@/components/console/console.css";
import PageHead from "@/components/console/PageHead";
import AskClient from "@/components/console/AskClient";

export const metadata: Metadata = { title: { absolute: "Ask | Basil & Brass Events" }, description: "Ask Basil & Brass in plain English about your events. Read-only, with the evidence shown beside every answer." };

export default function AskPage() {
  return (
    <div className="cx-page cx-page--narrow" style={{ maxWidth: 980 }}>
      <PageHead eyebrow="Ask the desk" title={<>Ask Basil &amp; Brass</>}>Plain-English questions about your events: who is silent, how many vegans, why someone is on the waitlist.</PageHead>
      <AskClient />
    </div>
  );
}
