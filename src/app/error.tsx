"use client";
import Link from "next/link";
import { useEffect } from "react";
import StateScreen from "@/components/shell/StateScreen";

export default function RouteError({ error, retry, reset }: { error: unknown; retry?: () => void; reset?: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest = typeof error === "object" && error && "digest" in error ? String((error as { digest?: string }).digest ?? "") : "";
  const again = () => (retry ? retry() : reset ? reset() : window.location.reload());
  return (
    <StateScreen
      kind="error"
      eyebrow="Something went wrong"
      title="The ghost light is on"
      actions={
        <>
          <button type="button" className="cc-btn cc-btn--primary" onClick={again}>Try again</button>
          <Link href="/" className="cc-btn">Go home</Link>
        </>
      }
    >
      <p>Something backstage failed while preparing this page. Nothing you uploaded was lost, and no email was sent because of this error.</p>
      {digest && <p>Reference for the logs: <code style={{ fontFamily: "var(--font-mono)" }}>{digest}</code></p>}
    </StateScreen>
  );
}
