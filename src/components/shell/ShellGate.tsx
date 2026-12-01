"use client";
import { usePathname } from "next/navigation";

/**
 * Hides the host's shell (curtain, navigation, footer, command palette) on the pages a GUEST sees. A guest on the RSVP
 * page, and a client on the read-only view, get no host navigation and no host controls at all: nothing rendered, not merely hidden.
 */
const GUEST_PREFIXES = ["/rsvp/", "/view/"];

export default function ShellGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  if (GUEST_PREFIXES.some((p) => pathname.startsWith(p))) return null;
  return <>{children}</>;
}
