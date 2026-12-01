import type { Metadata } from "next";
import "@/components/console/console.css";
import PageHead from "@/components/console/PageHead";
import SeasonList from "@/components/console/SeasonList";

export const metadata: Metadata = { title: { absolute: "Season | Basil & Brass Events" }, description: "Every event at a glance: phase, headcount against capacity, closing time." };

export default function SeasonPage() {
  return (
    <div className="cx-page">
      <PageHead eyebrow="The programme" title={<>The Season</>}>Every event, newest first. Open one to watch its stage fill.</PageHead>
      <SeasonList />
    </div>
  );
}
