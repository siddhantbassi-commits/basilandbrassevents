import type { Metadata } from "next";
import "@/components/console/console.css";
import PageHead from "@/components/console/PageHead";
import NeedsYou from "@/components/console/NeedsYou";

export const metadata: Metadata = {
  title: { absolute: "Needs you | Basil & Brass Events" },
  description: "Everything across your events that needs a person, ranked by urgency.",
};

export default function NeedsYouPage() {
  return (
    <div className="cx-page">
      <PageHead eyebrow="The prompt desk" title={<>Needs you</>}>
        Silent VIPs, bounced addresses, emails that did not send and windows about to close, across every event, with the most urgent first.
      </PageHead>
      <NeedsYou />
    </div>
  );
}
