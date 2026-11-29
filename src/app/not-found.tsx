import Link from "next/link";
import type { Metadata } from "next";
import StateScreen from "@/components/shell/StateScreen";

export const metadata: Metadata = { title: "Seat not found" };

export default function NotFound() {
  return (
    <StateScreen
      kind="missing"
      eyebrow="Error 404"
      title="This seat is empty"
      actions={
        <>
          <Link href="/" className="cc-btn cc-btn--primary">Go home</Link>
          <Link href="/events" className="cc-btn">See the season</Link>
        </>
      }
    >
      <p>There is nothing at this address: the page, the event or the run you were looking for does not exist (or the link was mistyped).</p>
      <p>Press <kbd className="cc-kbd">Ctrl</kbd> <kbd className="cc-kbd">K</kbd> to jump to any page.</p>
    </StateScreen>
  );
}
