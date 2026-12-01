import type { ReactNode } from "react";

/**
 * A soft entrance for every navigation, wired through src/app/template.tsx (a template remounts on each route change).
 * Pure CSS: opacity, a 12px rise and a blur that clears, about 380ms on the house curve. There is deliberately NO exit
 * animation: nothing waits, the new page is usable the instant it exists. Reduced motion: no movement at all.
 */
export default function PageTransition({ children }: { children: ReactNode }) {
  return <div className="cc-page-enter">{children}</div>;
}
