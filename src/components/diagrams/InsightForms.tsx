"use client";
import { useId } from "react";
import { Reveal } from "@/components/motion/Reveal";
import { apportion } from "@/components/console/insights";
import type { Funnel } from "@/components/console/insights";
import "./diagrams.css";

/**
 * Four animated forms for the Insights page. All of them draw only numbers they are given (from the real events); they
 * never invent a value. Each plays once, when it scrolls into view, with CSS (transform and opacity). The same figures are
 * always printed in a legend and in the page's "Show the numbers" tables.
 */
const WAFFLE_CLASSES = ["seated", "wait", "declined", "open"] as const;
const WAFFLE_LABEL = ["Seated", "Waitlisted", "Declined or unclear", "Not answered yet"] as const;

/** 100 chairs: each is one percent of everyone invited. */
export function ChairWaffle({ funnel }: { funnel: Funnel }) {
  const id = useId();
  const other = Math.max(0, funnel.invited - funnel.seated - funnel.waitlisted - funnel.declined);
  const counts = [funnel.seated, funnel.waitlisted, funnel.declined, other];
  const cells = apportion(counts, 100);
  const flat: number[] = cells.flatMap((n, k) => Array.from({ length: n }, () => k));
  const pct = (n: number) => (funnel.invited ? Math.round((n / funnel.invited) * 100) : 0);
  const alt = `A waffle of 100 chairs, each one percent of the ${funnel.invited} guests invited: ${counts.map((c, k) => `${WAFFLE_LABEL[k]} ${c} (${pct(c)}%)`).join(", ")}.`;
  return (
    <Reveal className="wf">
      <svg viewBox="0 0 200 200" className="wf__svg" role="img" aria-labelledby={id}>
        <title id={id}>{alt}</title>
        {flat.map((k, i) => {
          const x = (i % 10) * 20 + 10, y = Math.floor(i / 10) * 20 + 10;
          return (
            <g key={i} className={`wf__chair wf__chair--${WAFFLE_CLASSES[k]}`} style={{ ["--i" as string]: i, transform: `translate(${x}px, ${y}px)` }}>
              <g className="wf__pop"><rect x="-6" y="-4" width="12" height="9.5" rx="3" /><path d="M-6 -6.5Q0 -11 6 -6.5" fill="none" /></g>
            </g>
          );
        })}
      </svg>
      <ul className="wf__legend">
        {counts.map((c, k) => <li key={k}><span className={`wf__sw wf__sw--${WAFFLE_CLASSES[k]}`} aria-hidden="true" />{WAFFLE_LABEL[k]}: <strong>{c}</strong> ({pct(c)}%)</li>)}
      </ul>
    </Reveal>
  );
}

/** Guests to answered to said yes to seated, with ribbons whose width is the number of guests carried across. */
export function FlowFunnel({ funnel }: { funnel: Funnel }) {
  const id = useId();
  const stages = [
    { label: "Invited", n: funnel.invited, cls: "a" },
    { label: "Answered", n: funnel.answered, cls: "b" },
    { label: "Said yes", n: funnel.coming, cls: "c" },
    { label: "Seated", n: funnel.seated, cls: "d" },
  ];
  const W = 640, H = 230, colW = 22, top = 18, usable = H - top - 30;
  const max = Math.max(1, funnel.invited);
  const xs = [30, 30 + (W - 60 - colW) / 3, 30 + ((W - 60 - colW) * 2) / 3, W - 30 - colW];
  const hOf = (n: number) => Math.max(n > 0 ? 3 : 0, (n / max) * usable);
  const alt = `A funnel from ${stages.map((s) => `${s.label.toLowerCase()} ${s.n}`).join(" to ")}.`;
  return (
    <Reveal className="ff">
      <svg viewBox={`0 0 ${W} ${H}`} className="ff__svg" role="img" aria-labelledby={id}>
        <title id={id}>{alt}</title>
        {stages.slice(0, -1).map((s, i) => {
          const t = stages[i + 1]!;
          const x0 = xs[i]! + colW, x1 = xs[i + 1]!;
          const h0 = hOf(s.n), h1 = hOf(t.n), mid = (x0 + x1) / 2;
          const y0 = top + (usable - h0) / 2, y1 = top + (usable - h1) / 2;
          return <path key={i} className={`ff__ribbon ff__ribbon--${i}`} d={`M${x0} ${y0} C${mid} ${y0} ${mid} ${y1} ${x1} ${y1} L${x1} ${y1 + h1} C${mid} ${y1 + h1} ${mid} ${y0 + h0} ${x0} ${y0 + h0} Z`} style={{ ["--i" as string]: i }} />;
        })}
        {stages.map((s, i) => {
          const h = hOf(s.n);
          const lx = i === 0 ? xs[i]! : i === 3 ? xs[i]! + colW : xs[i]! + colW / 2;
          return (
            <g key={s.label}>
              <rect className={`ff__col ff__col--${s.cls}`} x={xs[i]} y={top + (usable - h) / 2} width={colW} height={h} rx="4" style={{ ["--i" as string]: i }} />
              <text x={lx} y={H - 8} textAnchor={i === 0 ? "start" : i === 3 ? "end" : "middle"} className="ff__t">{s.label}</text>
              <text x={lx} y={top - 5} textAnchor={i === 0 ? "start" : i === 3 ? "end" : "middle"} className="ff__n">{s.n}</text>
            </g>
          );
        })}
      </svg>
    </Reveal>
  );
}

const DIET_COLORS = ["var(--attending)", "var(--brass)", "var(--pending)", "var(--waitlist)", "var(--noreply)", "var(--velvet-glow)", "var(--declined)", "var(--brass-dim)"];

/** A ring of dots, one colour per requirement. When there are many people, one dot stands for several (it says so). */
export function DietRing({ diet }: { diet: { label: string; count: number }[] }) {
  const id = useId();
  const shown = diet.slice(0, 8);
  const total = shown.reduce((a, d) => a + d.count, 0);
  const maxDots = 96;
  const per = total > maxDots ? Math.ceil(total / maxDots) : 1;
  const dots = per === 1 ? shown.map((d) => d.count) : apportion(shown.map((d) => d.count), Math.round(total / per));
  const flat = dots.flatMap((n, k) => Array.from({ length: n }, () => k));
  const R = 78, C = 100;
  const alt = `A ring of dots for dietary needs: ${shown.map((d) => `${d.label} ${d.count}`).join(", ")}${per > 1 ? `. One dot stands for about ${per} people.` : ". One dot is one person."}`;
  return (
    <Reveal className="dr">
      <svg viewBox="0 0 200 200" className="dr__svg" role="img" aria-labelledby={id}>
        <title id={id}>{alt}</title>
        <circle cx={C} cy={C} r={R} fill="none" stroke="var(--line)" strokeDasharray="2 5" />
        {flat.map((k, i) => {
          const a = (i / Math.max(1, flat.length)) * Math.PI * 2 - Math.PI / 2;
          return <circle key={i} className="dr__dot" cx={C + Math.cos(a) * R} cy={C + Math.sin(a) * R} r={flat.length > 60 ? 4.2 : 5.5} fill={DIET_COLORS[k % 8]} style={{ ["--i" as string]: i }} />;
        })}
        <text x={C} y={C - 2} textAnchor="middle" className="dr__big">{total}</text>
        <text x={C} y={C + 16} textAnchor="middle" className="dr__sub">{per > 1 ? `people · 1 dot ≈ ${per}` : "people"}</text>
      </svg>
      <ul className="wf__legend">
        {shown.map((d, k) => <li key={d.label}><span className="wf__sw" style={{ background: DIET_COLORS[k % 8] }} aria-hidden="true" />{d.label}: <strong>{d.count}</strong></li>)}
      </ul>
    </Reveal>
  );
}

/** Replies by hour of day (Indian time), as a ring of 24 wedges: the longer and brighter, the more replies came in that hour. */
export function HourRing({ hours }: { hours: number[] }) {
  const id = useId();
  const max = Math.max(1, ...hours);
  const C = 110, r0 = 38, r1 = 100;
  const alt = `Replies by hour of day, Indian time: ${hours.map((n, h) => (n ? `${h}:00 ${n}` : "")).filter(Boolean).join(", ")}.`;
  return (
    <Reveal className="hr">
      <svg viewBox="-26 -10 272 240" className="hr__svg" role="img" aria-labelledby={id}>
        <title id={id}>{alt}</title>
        {hours.map((n, h) => {
          const a0 = (h / 24) * Math.PI * 2 - Math.PI / 2 + 0.02, a1 = ((h + 1) / 24) * Math.PI * 2 - Math.PI / 2 - 0.02;
          const rr = r0 + (n / max) * (r1 - r0);
          const p = (r: number, a: number) => `${C + Math.cos(a) * r} ${C + Math.sin(a) * r}`;
          return <path key={h} className="hr__wedge" d={`M${p(r0, a0)} L${p(rr, a0)} A${rr} ${rr} 0 0 1 ${p(rr, a1)} L${p(r0, a1)} A${r0} ${r0} 0 0 0 ${p(r0, a0)} Z`} fill={n ? "var(--brass-bright)" : "var(--line)"} fillOpacity={n ? 0.35 + 0.65 * (n / max) : 0.5} style={{ ["--i" as string]: h }} />;
        })}
        {[0, 6, 12, 18].map((h) => { const a = (h / 24) * Math.PI * 2 - Math.PI / 2; return <text key={h} x={C + Math.cos(a) * (r1 + 9)} y={C + Math.sin(a) * (r1 + 9) + 4} textAnchor="middle" className="hr__lab">{h === 0 ? "12am" : h === 12 ? "12pm" : h < 12 ? `${h}am` : `${h - 12}pm`}</text>; })}
        <text x={C} y={C + 2} textAnchor="middle" className="dr__big" style={{ fontSize: 20 }}>{hours.reduce((a, b) => a + b, 0)}</text>
        <text x={C} y={C + 16} textAnchor="middle" className="dr__sub">replies</text>
      </svg>
    </Reveal>
  );
}
