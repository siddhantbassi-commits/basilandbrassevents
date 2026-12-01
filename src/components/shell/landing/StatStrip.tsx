import styles from "./landing.module.css";
import { Reveal, Stagger } from "@/components/motion/Reveal";
import CountUp from "@/components/motion/CountUp";

export default function StatStrip() {
  return (
    <Reveal as="section" className={styles.stats} aria-labelledby="stats-h">
      <h2 id="stats-h" className="sr-only">The problem, in the brief&apos;s own figures</h2>
      <p className={styles.statsTag}>The brief&apos;s own figures: given to us in the case, not measured by us</p>
      <Stagger as="dl" className={styles.statGrid}>
        <div className={styles.stat}>
          <dt className={styles.statLabel}>events a month</dt>
          <dd className={styles.statNum}><CountUp value={15} duration={900} /></dd>
        </div>
        <div className={styles.stat}>
          <dt className={styles.statLabel}>headcounts come out wrong</dt>
          <dd className={styles.statNum}>
            <CountUp value={1} duration={600} /> <span className={styles.statUnit}>in</span> <CountUp value={3} duration={800} />
            <span className={styles.threeSeats} aria-hidden="true">
              <i /><i /><i className={styles.wrong} />
            </span>
          </dd>
        </div>
        <div className={styles.stat}>
          <dt className={styles.statLabel}>lost each time a count is wrong</dt>
          <dd className={styles.statNum}><CountUp value={40000} prefix="₹" duration={1300} /> <span className={styles.statUnit}>to</span> <CountUp value={60000} prefix="₹" duration={1500} /></dd>
        </div>
      </Stagger>
      <p className={styles.statWork}>
        Worked through, as arithmetic on those figures and not a measurement: 15 events × one in three ≈ 5 wrong counts a month, at ₹40,000 to ₹60,000 each, is roughly ₹2,00,000 to ₹3,00,000 a month.
      </p>
    </Reveal>
  );
}
