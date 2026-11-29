import Link from "next/link";
import ReplayCurtainButton from "@/components/curtain/ReplayCurtainButton";
import Logo from "./Logo";
import { NAV_ITEMS, REPO_URL } from "./nav-items";
import styles from "./shell.module.css";

/** Server component: the build commit is read on the server and passed in. */
export default function Footer({ commit }: { commit: string | null }) {
  const short = commit ? commit.slice(0, 7) : null;
  return (
    <footer className={styles.footer}>
      <div className={`cc-container ${styles.footInner}`}>
        <div className={styles.footBrand}>
          <Logo size={26} />
          <div>
            <p className={styles.footTitle}>Basil &amp; Brass Events</p>
            <p className={styles.footSub}>RSVP and headcount desk. Pune.</p>
          </div>
        </div>
        <nav aria-label="Footer" className={styles.footNav}>
          <ul>
            {NAV_ITEMS.slice(1).map((n) => (
              <li key={n.href}>
                <Link href={n.href}>{n.label}</Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className={styles.footMeta}>
          <ReplayCurtainButton className={styles.footBtn} />
          <p>
            Press <kbd className="cc-kbd">?</kbd> for keyboard shortcuts.
          </p>
          <p className={styles.build}>
            Build{" "}
            {short ? (
              <a href={`${REPO_URL}/commit/${commit}`} target="_blank" rel="noopener noreferrer" className={styles.sha}>
                {short}
                <span className="sr-only"> (opens the commit on GitHub)</span>
              </a>
            ) : (
              <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className={styles.sha}>
                local build
                <span className="sr-only"> (opens the repository on GitHub)</span>
              </a>
            )}
          </p>
        </div>
      </div>
    </footer>
  );
}
