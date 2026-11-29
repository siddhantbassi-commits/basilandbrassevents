import type { Metadata } from "next";
import "@/components/console/console.css";
import GlobalMail from "@/components/console/GlobalMail";

export const metadata: Metadata = { title: { absolute: "Mail Room | Basil & Brass Events" }, description: "Every email Basil & Brass Events sent or received, across recent events, exactly as written." };

export default function MailPage() {
  return (
    <div className="cx-page">
      <p className="cx-eyebrow">The postbox</p>
      <h1>The Mail Room</h1>
      <p className="cx-lede">Every invitation, reminder, question, reply and final headcount, across your recent events. In sandbox mode this is the only place the mail lands.</p>
      <GlobalMail />
    </div>
  );
}
