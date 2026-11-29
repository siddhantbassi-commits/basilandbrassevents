import type { Metadata } from "next";
import "@/components/console/console.css";
import InsightsView from "@/components/console/InsightsView";

export const metadata: Metadata = { title: { absolute: "Insights | Basil & Brass Events" }, description: "Season analytics: response funnel, reply timing, which reminder worked, dietary mix and an honest money-saved estimate." };

export default function InsightsPage() {
  return (
    <div className="cx-page">
      <p className="cx-eyebrow">The season in numbers</p>
      <h1>Insights</h1>
      <p className="cx-lede">Every chart is drawn from real events and real messages. Where there is nothing to draw, it says so.</p>
      <InsightsView />
    </div>
  );
}
