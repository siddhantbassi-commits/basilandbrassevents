import type { Metadata } from "next";
import ShareClient from "@/components/share/ShareClient";

export const dynamic = "force-dynamic";

// A client's private link: never indexed, never followed, and never leaked to another site as a referrer.
export const metadata: Metadata = {
  title: { absolute: "Live event view | Basil & Brass Events" },
  description: "A live, read-only view of an event.",
  robots: { index: false, follow: false, nocache: true, noarchive: true, nosnippet: true, noimageindex: true },
  referrer: "no-referrer",
};

export default async function ClientViewPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ShareClient token={token} />;
}
