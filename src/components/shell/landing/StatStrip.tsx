import styles from "./landing.module.css";

export default function StatStrip() {
  return (
    <section className={styles.stats} aria-labelledby="stats-h">
      <h2 id="stats-h" className="sr-only">The problem, in the brief&apos;s own figures</h2>
      <p className={styles.statsTag}>The brief&apos;s own figures: given to us in the case, not measured by us</p>
      <dl className={styles.statGrid}>
        <div className={styles.stat}>
          <dt className={styles.statLabel}>events a month</dt>
          <dd className={styles.statNum}>15</dd>
        </div>
        <div className={styles.stat}>
          <dt className={styles.statLabel}>headcounts come out wrong</dt>
          <dd className={styles.statNum}>
            1 <span className={styles.statUnit}>in</span> 3
            <span className={styles.threeSeats} aria-hidden="true">
              <i /><i /><i className={styles.wrong} />
            </span>
          </dd>
        </div>
        <div className={styles.stat}>
          <dt className={styles.statLabel}>lost each time a count is wrong</dt>
          <dd className={styles.statNum}>₹40,000 <span className={styles.statUnit}>to</span> ₹60,000</dd>
        </div>
      </dl>
      <p className={styles.statWork}>
        Worked through, as arithmetic on those figures and not a measurement: 15 events × one in three ≈ 5 wrong counts a month, at ₹40,000 to ₹60,000 each, is roughly ₹2,00,000 to ₹3,00,000 a month.
      </p>
    </section>
  );
}
