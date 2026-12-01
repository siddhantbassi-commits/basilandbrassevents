import type { Metadata } from "next";
import "@/components/console/console.css";
import PageHead from "@/components/console/PageHead";
import GlobalMail from "@/components/console/GlobalMail";

export const metadata: Metadata = { title: { absolute: "Mail Room | Basil & Brass Events" }, description: "Every email Basil & Brass Events sent or received, across recent events, exactly as written." };

export default function MailPage() {
  return (
    <div className="cx-page">
      <PageHead eyebrow="The postbox" title={<>The Mail Room</>}>Every invitation, reminder, question, reply and final headcount, across your recent events. In sandbox mode this is the only place the mail lands.</PageHead>
      <GlobalMail />
    </div>
  );
}
