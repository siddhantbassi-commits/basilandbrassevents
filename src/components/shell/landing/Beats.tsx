import styles from "./landing.module.css";
import { Stagger } from "@/components/motion/Reveal";

const BEATS = [
  {
    n: "1",
    title: "Invite",
    text: "Every guest on your roster gets one email: are you coming, are you bringing anyone, any dietary needs. Each carries its own reply address, so an answer always finds its guest.",
    art: (
      <svg viewBox="0 0 160 110" aria-hidden="true" focusable="false">
        <g className={styles.draw}>
          <rect x="44" y="40" width="72" height="50" rx="6" fill="var(--card)" stroke="var(--brass)" strokeWidth="2" />
          <path d="M44 46l36 26 36-26" fill="none" stroke="var(--brass)" strokeWidth="2" strokeLinejoin="round" />
        </g>
        {[0, 1, 2].map((i) => (
          <g key={i} className={styles.fly} style={{ animationDelay: `${i * 0.25}s` }}>
            <rect x={8 + i * 52} y={8 + (i % 2) * 6} width="30" height="20" rx="3" fill="var(--velvet)" stroke="var(--brass-bright)" strokeWidth="1.500" />
            <path d={`M${8 + i * 52} ${10 + (i % 2) * 6}l15 10 15-10`} fill="none" stroke="var(--brass-bright)" strokeWidth="1.500" />
          </g>
        ))}
      </svg>
    ),
  },
  {
    n: "2",
    title: "Chase, politely",
    text: "Anyone silent gets a reminder after your gap, two at most, and never after the window closes. A guest who says no, or asks to be left alone, is never emailed again.",
    art: (
      <svg viewBox="0 0 160 110" aria-hidden="true" focusable="false">
        <g className={styles.draw}>
          <circle cx="80" cy="56" r="34" fill="var(--bg-raised)" stroke="var(--brass)" strokeWidth="2.500" />
          <path d="M80 34v22l15 9" fill="none" stroke="var(--brass-bright)" strokeWidth="3" strokeLinecap="round" />
        </g>
        <g className={styles.pop} style={{ animationDelay: ".3s" }}><circle cx="132" cy="22" r="11" fill="var(--velvet)" stroke="var(--brass-bright)" strokeWidth="1.500" /><text x="132" y="26.500" textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--ivory)">1</text></g>
        <g className={styles.pop} style={{ animationDelay: ".55s" }}><circle cx="132" cy="52" r="11" fill="var(--velvet)" stroke="var(--brass-bright)" strokeWidth="1.500" /><text x="132" y="56.500" textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--ivory)">2</text></g>
        <text x="132" y="82" textAnchor="middle" fontSize="9" fill="var(--text-muted)">at most</text>
      </svg>
    ),
  },
  {
    n: "3",
    title: "Read, then seat",
    text: "Replies are read in plain English, and Hinglish. A fixed rulebook, not the AI, decides the seats: VIPs first, then first to reply, parties never split. Whoever does not fit waits in the wings.",
    art: (
      <svg viewBox="0 0 160 110" aria-hidden="true" focusable="false">
        <g className={styles.draw}>
          <path d="M14 14h66a8 8 0 018 8v24a8 8 0 01-8 8H44l-14 12V54H14a8 8 0 01-8-8V22a8 8 0 018-8z" fill="var(--card)" stroke="var(--brass)" strokeWidth="2" />
          <path d="M20 28h50M20 38h34" stroke="var(--card-muted)" strokeWidth="3" strokeLinecap="round" />
        </g>
        <g className={styles.slide}>
          <rect x="96" y="58" width="52" height="34" rx="7" fill="var(--card)" stroke="var(--attending)" strokeWidth="2.500" />
          <circle cx="110" cy="75" r="8" fill="var(--attending-bg)" stroke="var(--attending)" strokeWidth="2.500" />
          <path d="M106.500 75l3 3 5-6" fill="none" stroke="var(--on-card-attending)" strokeWidth="2.200" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M124 70h18M124 80h12" stroke="var(--card-muted)" strokeWidth="3" strokeLinecap="round" />
        </g>
        <path d="M70 60c14 0 14 10 24 14" fill="none" stroke="var(--brass-bright)" strokeWidth="1.800" strokeDasharray="3 4" />
      </svg>
    ),
  },
  {
    n: "4",
    title: "The curtain call",
    text: "When the window closes you get one email: Final headcount, a line per guest, the total with plus-ones, and a count of every dietary need. A silent VIP gets a separate escalation straight away.",
    art: (
      <svg viewBox="0 0 160 110" aria-hidden="true" focusable="false">
        <g className={styles.draw}>
          <path d="M20 100V50C20 26 46 12 80 12s60 14 60 38v50" fill="var(--velvet)" stroke="var(--brass)" strokeWidth="2.500" />
          <rect x="14" y="98" width="132" height="8" rx="4" fill="var(--brass)" />
        </g>
        <text x="80" y="68" textAnchor="middle" fontSize="38" fontWeight="700" className={styles.numPop} style={{ fill: "var(--brass-bright)", fontFamily: "var(--font-display)" }}>57</text>
        {[[40, 30], [120, 30], [28, 60], [132, 62], [60, 20], [100, 20]].map(([x, y], i) => (
          <circle key={i} className={styles.spark} cx={x} cy={y} r="2.500" fill="var(--brass-bright)" style={{ animationDelay: `${0.4 + i * 0.12}s` }} />
        ))}
      </svg>
    ),
  },
] as const;

export default function Beats() {
  return (
    <Stagger as="ol" className={styles.beats}>
      {BEATS.map((b) => (
        <li key={b.n} className={styles.beat}>
          <div className={styles.beatArt}>{b.art}</div>
          <p className={styles.beatN} aria-hidden="true">{b.n}</p>
          <h3>{b.title}</h3>
          <p>{b.text}</p>
        </li>
      ))}
    </Stagger>
  );
}
