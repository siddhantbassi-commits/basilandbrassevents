import type { ReactNode } from "react";
import styles from "./state.module.css";

/** In-theme full-page message (404, error, loading). No hooks, usable from server and client components. */
export default function StateScreen({ kind, eyebrow, title, children, actions }: { kind: "missing" | "error" | "loading"; eyebrow: string; title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <section className={styles.wrap} aria-labelledby="state-title" data-state={kind}>
      <div className={styles.art} aria-hidden="true">
        <svg viewBox="0 0 240 200" width="240" height="200" focusable="false">
          <defs>
            <radialGradient id={`beam-${kind}`} cx="50%" cy="0%" r="90%">
              <stop offset="0" stopColor="#fff3c9" stopOpacity={kind === "error" ? 0.12 : 0.5} />
              <stop offset="1" stopColor="#fff3c9" stopOpacity="0" />
            </radialGradient>
          </defs>
          <path d="M92 0h56l44 176H48z" fill={`url(#beam-${kind})`} className={styles.beam} />
          <ellipse cx="120" cy="178" rx="62" ry="9" fill="var(--velvet)" opacity="0.7" />
          {kind === "error" ? (
            <g>
              <path d="M104 178v-70M136 178v-70M104 118h32" stroke="var(--brass)" strokeWidth="4" strokeLinecap="round" />
              <circle cx="120" cy="92" r="17" fill="var(--brass-bright)" opacity="0.9" />
              <circle cx="120" cy="92" r="26" fill="var(--brass-bright)" opacity="0.18" />
            </g>
          ) : (
            <g stroke="var(--brass)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" fill="none">
              <rect x="98" y="118" width="44" height="28" rx="6" fill="var(--velvet)" />
              <path d="M102 118V80c0-6 4-10 10-10h16c6 0 10 4 10 10v38" />
              <path d="M104 146v32M136 146v32" />
            </g>
          )}
        </svg>
      </div>
      <p className="cc-eyebrow">{eyebrow}</p>
      <h1 id="state-title" className={styles.title}>{title}</h1>
      {children && <div className={styles.body}>{children}</div>}
      {actions && <div className={styles.actions}>{actions}</div>}
    </section>
  );
}
