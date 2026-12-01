import type { ReactNode } from "react";
import { Stagger } from "@/components/motion/Reveal";

/** The eyebrow, title and lede every console page opens with; the three lines settle in one after another. */
export default function PageHead({ eyebrow, title, children }: { eyebrow: string; title: ReactNode; children?: ReactNode }) {
  return (
    <Stagger as="header" className="cx-pagehead">
      <p className="cx-eyebrow">{eyebrow}</p>
      <h1>{title}</h1>
      {children ? <p className="cx-lede">{children}</p> : null}
    </Stagger>
  );
}
