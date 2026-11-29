import { layoutRoom, METRICS } from "@/components/stage/geometry";
import styles from "./landing.module.css";

/** A static, made-up room: three tables, some seats taken, one held for a silent VIP, two parties in the wings. Illustration only. */
const TAKEN = new Set([0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 16, 17, 18, 19, 20]);
const PLUS = new Set([5, 11, 17]);
const HELD = new Set([7]);
const INITIALS = ["AM", "+1", "RK", "SP", "DN", "+1", "TJ", "", "LB", "VK", "+1", "MS", "HR", "NA", "", "", "PG", "+1", "KD", "OS", "FW"];

export default function StagePreview() {
  const l = layoutRoom(24, "tables", "compact", 640);
  const m = METRICS.compact;
  const W = l.width;
  const H = l.height + 30;
  return (
    <figure className={styles.preview}>
      <div className={styles.previewArch}>
        <span className={styles.previewTitle}>The Anniversary Dinner</span>
        <span className={styles.previewNums}>18 <small>/ 24</small></span>
      </div>
      <svg viewBox={`0 0 ${W + 120} ${H}`} role="img" aria-label="Illustration of the stage: three banquet tables of eight chairs, most taken by guests with green status rings, one chair held with a gold dashed outline for a silent VIP, and two waitlisted parties standing in the wings at the right." className={styles.previewSvg}>
        <defs>
          <radialGradient id="pv-floor" cx="50%" cy="100%" r="90%"><stop offset="0" stopColor="var(--floor-2)" /><stop offset="1" stopColor="var(--floor)" /></radialGradient>
          <radialGradient id="pv-table" cx="40%" cy="35%" r="75%"><stop offset="0" stopColor="var(--velvet-glow)" /><stop offset="1" stopColor="var(--table-fill)" /></radialGradient>
        </defs>
        <rect width={W + 120} height={H} fill="url(#pv-floor)" />
        {l.groups.map((g) => g.kind === "table" && (
          <g key={g.index}>
            <circle cx={g.cx} cy={g.cy} r={g.r} fill="url(#pv-table)" style={{ stroke: "var(--table-stroke)" }} strokeWidth={2} />
            <text x={g.cx} y={g.cy + 4} textAnchor="middle" fontSize={12} style={{ fill: "var(--ivory)", fontFamily: "var(--font-display)", fontWeight: 600 }}>T{g.index + 1}</text>
          </g>
        ))}
        {l.chairs.map((c) => {
          const taken = TAKEN.has(c.index);
          if (HELD.has(c.index))
            return <circle key={c.index} cx={c.x} cy={c.y} r={19} fill="rgba(201,162,75,.12)" style={{ stroke: "var(--brass-bright)" }} strokeWidth={2} strokeDasharray="4 3.500" />;
          if (!taken)
            return (
              <g key={c.index} transform={`translate(${c.x} ${c.y}) rotate(${(c.angle ?? -90) + 90}) scale(.78)`} fill="none" style={{ stroke: "var(--line-strong)" }} strokeWidth={1.6} strokeLinecap="round">
                <rect x={-9} y={-7} width={18} height={15} rx={4} /><path d="M-9 -10 Q0 -17 9 -10" />
              </g>
            );
          return (
            <g key={c.index} className={styles.pvSeat} style={{ animationDelay: `${(c.index % 12) * 60}ms` }}>
              <circle cx={c.x} cy={c.y} r={m.cardW / 2 - 3} style={{ fill: "var(--card)", stroke: "var(--attending)" }} strokeWidth={3.5} strokeDasharray={PLUS.has(c.index) ? "5 3" : undefined} />
              <text x={c.x} y={c.y + 4} textAnchor="middle" fontSize={10.500} fontWeight={700} style={{ fill: "var(--card-text)" }}>{INITIALS[c.index] || "GU"}</text>
            </g>
          );
        })}
        {/* the wings */}
        <rect x={W + 8} y={8} width={104} height={H - 16} rx={10} fill="rgba(58,10,23,.55)" style={{ stroke: "var(--brass-dim)" }} />
        <text x={W + 60} y={28} textAnchor="middle" fontSize={11} style={{ fill: "var(--brass-bright)", fontFamily: "var(--font-display)", fontWeight: 600 }}>In the wings</text>
        {[0, 1].map((i) => (
          <g key={i} transform={`translate(${W + 60} ${64 + i * 58})`}>
            <rect x={-44} y={-22} width={88} height={44} rx={9} style={{ fill: "var(--card)", stroke: "var(--waitlist)" }} strokeWidth={2} />
            <text x={-30} y={4} fontSize={10.500} fontWeight={700} style={{ fill: "var(--on-card-waitlist)" }}>#{i + 1}</text>
            <text x={-10} y={-2} fontSize={10} fontWeight={600} style={{ fill: "var(--card-text)" }}>{i === 0 ? "Party of 3" : "Party of 2"}</text>
            <text x={-10} y={11} fontSize={9} style={{ fill: "var(--on-card-waitlist)" }}>Waitlisted</text>
          </g>
        ))}
      </svg>
      <div className={styles.previewPlatform} aria-hidden="true">18 seated · 5 free · 1 held</div>
      <figcaption className={styles.previewCap}>An illustration with made-up names. Your own events draw the same way, live, with one chair for every seat of the venue.</figcaption>
    </figure>
  );
}
