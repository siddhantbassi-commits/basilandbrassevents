"use client";
import { Crown, Hourglass, Users } from "lucide-react";
import type { RunView } from "@/lib/types";
import { DietIcon } from "@/components/stage/DietIcon";
import { STATUS } from "@/components/stage/labels";
import styles from "./event.module.css";

/**
 * "At a glance": the persistent side panel of the event page. It only appears on wide screens (CSS hides it below 1920px, where the
 * Stage already has the whole width), and only repeats what the view already says: headcount, who is where, dietary mix, the queue.
 */
export default function Glance({ view }: { view: RunView }) {
  const { outcome, run } = view;
  const rows = outcome.rows;
  const count = (s: keyof typeof STATUS) => rows.filter((r) => r.status === s).length;
  const attendingParties = count("ATTENDING");
  const waitlisted = rows.filter((r) => r.status === "WAITLISTED").sort((a, b) => (a.waitlistPosition ?? 999) - (b.waitlistPosition ?? 999));
  const waitingPeople = waitlisted.reduce((n, r) => n + r.requestedSeats, 0);
  const pct = outcome.capacity > 0 ? Math.min(100, Math.round((outcome.totalHeadcount / outcome.capacity) * 100)) : 0;
  const silent = rows.filter((r) => r.silentVip);
  const open = run.phase === "OPEN" || run.phase === "CLOSING";
  const diet = outcome.dietary;
  const dietMax = Math.max(1, ...diet.map((d) => d.count));
  const stats: { key: keyof typeof STATUS; n: number }[] = [
    { key: "ATTENDING", n: attendingParties },
    { key: "WAITLISTED", n: waitlisted.length },
    { key: "DECLINED", n: count("DECLINED") },
    { key: "NO_REPLY", n: count("NO_REPLY") },
  ];
  return (
    <section className={styles.glance} aria-labelledby="glance-h" data-testid="glance">
      <h2 id="glance-h" className={styles.glanceH}><Users size={18} aria-hidden="true" /> At a glance</h2>
      <p className={styles.glanceBig}>
        <span className={styles.glanceNum}>{outcome.totalHeadcount}</span>
        <span className={styles.glanceOf}> of {outcome.capacity} seats{open ? " so far" : ""}</span>
      </p>
      <div className={styles.glanceMeter} role="img" aria-label={`${outcome.totalHeadcount} of ${outcome.capacity} seats filled`}><span style={{ width: `${pct}%` }} /></div>
      <p className={styles.glanceSub}>{outcome.seatsFree} seat{outcome.seatsFree === 1 ? "" : "s"} free{open ? ` · could end between ${outcome.projectedMin} and ${outcome.projectedMax}` : ""}</p>

      <dl className={styles.glanceStats}>
        {stats.map(({ key, n }) => (
          <div key={key} style={{ ["--ring" as string]: STATUS[key].ring }}>
            <dt>{STATUS[key].word}</dt>
            <dd>{n}</dd>
          </div>
        ))}
      </dl>

      {silent.length > 0 && open ? (
        <p className={styles.glanceNote}><Crown size={14} aria-hidden="true" /> {silent.length} VIP{silent.length === 1 ? "" : "s"} silent: {silent.map((r) => r.name).join(", ")}</p>
      ) : null}

      <h3 className={styles.glanceH3}>Dietary, seated people</h3>
      {diet.length === 0 ? (
        <p className={styles.glanceEmpty}>No seated guest has stated a dietary need.</p>
      ) : (
        <ul className={styles.glanceDiet}>
          {diet.map((d) => (
            <li key={d.label}>
              <span className={styles.glanceDietL}><DietIcon label={d.label} size={14} /> {d.label}</span>
              <span className={styles.glanceBar} aria-hidden="true"><span style={{ width: `${Math.round((d.count / dietMax) * 100)}%` }} /></span>
              <span className={styles.glanceDietN}>{d.count}</span>
            </li>
          ))}
        </ul>
      )}

      <h3 className={styles.glanceH3}><Hourglass size={14} aria-hidden="true" /> Waitlist</h3>
      {waitlisted.length === 0 ? (
        <p className={styles.glanceEmpty}>Nobody is waiting. Everyone who said yes has a seat.</p>
      ) : (
        <>
          <p className={styles.glanceSub}>{waitlisted.length} part{waitlisted.length === 1 ? "y" : "ies"}, {waitingPeople} people. The first party that fits takes the next free seat.</p>
          <ol className={styles.glanceQueue}>
            {waitlisted.slice(0, 5).map((r) => (
              <li key={r.guestId}><span className={styles.glancePos}>#{r.waitlistPosition ?? "?"}</span> <span className={styles.glanceName}>{r.name}</span> <span className={styles.glanceSub}>party of {r.requestedSeats}</span></li>
            ))}
          </ol>
          {waitlisted.length > 5 ? <p className={styles.glanceSub}>and {waitlisted.length - 5} more, in the wings on the Stage.</p> : null}
        </>
      )}
    </section>
  );
}
