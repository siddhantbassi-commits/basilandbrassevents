import type { Metadata } from "next";
import "@/components/console/console.css";
import DemoShow from "@/components/console/DemoShow";

export const metadata: Metadata = { title: { absolute: "Sample show | Basil & Brass Events" }, description: "One button runs a 40-guest sandbox event in about 45 seconds, with scripted replies, so you can watch the stage fill and the final headcount land." };

export default function DemoPage() {
  return (
    <div className="cx-page cx-page--narrow">
      <p className="cx-eyebrow">Opening night</p>
      <h1>Run a sample show</h1>
      <p className="cx-lede">One button, one minute: a whole event from invitations to the final headcount, played out on a fast clock with pretend guests.</p>
      <DemoShow />
    </div>
  );
}
