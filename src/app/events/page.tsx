import type { Metadata } from "next";
import "@/components/console/console.css";
import SeasonList from "@/components/console/SeasonList";

export const metadata: Metadata = { title: { absolute: "Season | Basil & Brass Events" }, description: "Every event at a glance: phase, headcount against capacity, closing time." };

export default function SeasonPage() {
  return (
    <div className="cx-page">
      <p className="cx-eyebrow">The programme</p>
      <h1>The Season</h1>
      <p className="cx-lede">Every event, newest first. Open one to watch its stage fill.</p>
      <SeasonList />
    </div>
  );
}
