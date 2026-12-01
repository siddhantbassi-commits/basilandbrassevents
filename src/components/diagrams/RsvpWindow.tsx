"use client";
import { Check } from "lucide-react";
import { useId, useMemo } from "react";
import { useNarrow } from "@/components/motion/hooks";
import { useTimelinePlayer } from "@/components/motion/useTimelinePlayer";
import DiagramFrame from "./DiagramFrame";
import { CHAPTERS, GUARANTEES, LANES, MARKS, buildWindowScene, laneXOf, ringPoint, winLayout } from "./window-scene";

const DESCRIPTION = "An animated clock ring for the RSVP window. The hand sweeps once round. At the start every guest gets an invitation. One gap later the guests who have not replied get reminder 1. Two gaps in, they get reminder 2, and there is never a third. At the close the host gets one final headcount email. Three example guests show the guarantees: Asha replies at once and is not reminded, Dev declines after reminder 1 and is never emailed again, Isha stays silent and gets both reminders.";

function Mail({ s }: { s: "sent" | "skip" | "never" | "yes" | "no" | "silent" }) {
  if (s === "yes") return <><circle r="12" fill="var(--attending)" /><path d="M-5 0.5l3.5 3.8 7-8" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></>;
  if (s === "no") return <><circle r="12" fill="var(--declined)" /><path d="M-4.5 -4.5l9 9M4.5 -4.5l-9 9" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" /></>;
  if (s === "silent") return <><circle r="12" fill="var(--noreply-bg)" stroke="var(--noreply)" strokeWidth="2" /><path d="M-5 0h10" stroke="var(--noreply-text)" strokeWidth="2.4" strokeLinecap="round" /></>;
  const dim = s === "skip" || s === "never";
  return (
    <g opacity={dim ? 0.55 : 1}>
      <rect x="-13" y="-9" width="26" height="18" rx="3" fill={dim ? "none" : "var(--card)"} stroke={s === "never" ? "var(--noreply)" : "var(--brass)"} strokeWidth="1.7" strokeDasharray={dim ? "3 2.5" : undefined} />
      <path d="M-12 -7l12 8 12-8" fill="none" stroke={s === "never" ? "var(--noreply)" : "var(--brass)"} strokeWidth="1.6" strokeLinejoin="round" />
      {s === "never" ? <path d="M-16 11L16 -11" stroke="var(--noreply)" strokeWidth="2.4" strokeLinecap="round" /> : null}
    </g>
  );
}

export default function RsvpWindow({ compact = false }: { compact?: boolean }) {
  const narrow = useNarrow(640);
  return <Window key={narrow ? "tall" : "wide"} kind={narrow ? "tall" : "wide"} compact={compact} />;
}

function Window({ kind, compact }: { kind: "wide" | "tall"; compact: boolean }) {
  const uid = useId().replace(/:/g, "");
  const L = useMemo(() => winLayout(kind), [kind]);
  const scene = useMemo(() => buildWindowScene(L), [L]);
  const player = useTimelinePlayer(scene, CHAPTERS);
  const b = player.bind;
  const fs = kind === "wide" ? 1 : 1.1;
  const C = 2 * Math.PI * L.ring.r;
  return (
    <DiagramFrame
      title="The RSVP window"
      description={DESCRIPTION}
      player={player}
      chapters={CHAPTERS}
      kicker="The RSVP window"
      compactControls={compact}
      footnote="One sweep of the clock is the whole window; the gap between reminders is set per event. Envelope: an email sent. Dashed: not needed. Struck through: never sent."
      extra={
        <ul className="dg-guar" aria-label="The guarantees, as the clock passes them">
          {GUARANTEES.map((g) => (
            <li key={g.id} className="dg-guar__item"><span ref={b(g.id) as React.Ref<HTMLSpanElement>} className="dg-guar__tick" aria-hidden="true"><Check size={14} /></span>{g.text}</li>
          ))}
        </ul>
      }
    >
      <svg className="dg__svg" viewBox={`0 0 ${L.W} ${L.H}`} role="img" aria-label={DESCRIPTION}>
        <defs>
          <radialGradient id={`${uid}-face`} cx="50%" cy="40%" r="70%"><stop offset="0" stopColor="var(--velvet-glow)" stopOpacity="0.55" /><stop offset="1" stopColor="var(--velvet-deep)" stopOpacity="0.2" /></radialGradient>
        </defs>
        {/* the clock */}
        <circle cx={L.ring.cx} cy={L.ring.cy} r={L.ring.r - 18} fill={`url(#${uid}-face)`} />
        <circle cx={L.ring.cx} cy={L.ring.cy} r={L.ring.r} fill="none" stroke="var(--line-strong)" strokeWidth="10" />
        <circle ref={b("arc")} cx={L.ring.cx} cy={L.ring.cy} r={L.ring.r} fill="none" stroke="var(--brass-bright)" strokeWidth="10" strokeLinecap="round" pathLength="1" strokeDasharray="1" transform={`rotate(-90 ${L.ring.cx} ${L.ring.cy})`} style={{ strokeDashoffset: 1 }} />
        {Array.from({ length: 36 }, (_, i) => { const a = (i * 10 - 90) * Math.PI / 180, r0 = L.ring.r - 24, r1 = L.ring.r - (i % 3 === 0 ? 34 : 30); return <line key={i} x1={L.ring.cx + Math.cos(a) * r0} y1={L.ring.cy + Math.sin(a) * r0} x2={L.ring.cx + Math.cos(a) * r1} y2={L.ring.cy + Math.sin(a) * r1} stroke="var(--line-strong)" strokeWidth="1.4" />; })}
        <g ref={b("hand")}>
          <line x1="0" y1="8" x2="0" y2={-(L.ring.r - 30)} stroke="var(--brass-bright)" strokeWidth="3.4" strokeLinecap="round" />
          <circle r="7" fill="var(--brass-bright)" /><circle r="2.6" fill="var(--velvet-deep)" />
        </g>
        <text x={L.ring.cx} y={L.ring.cy + 46} textAnchor="middle" fontSize={12 * fs} className="mut" letterSpacing="0.14em">RSVP WINDOW</text>
        {MARKS.map((m) => {
          const out = ringPoint(L, m.frac, L.ring.r + 34);
          const anchor = m.frac === 0 ? "end" : m.frac === 1 ? "start" : m.frac < 0.5 ? "start" : "end";
          const dx = m.frac === 0 ? -22 : m.frac === 1 ? 22 : m.frac < 0.5 ? -26 : 26;
          const above = m.frac === 0 || m.frac === 1;
          return (
            <g key={m.id}>
              <g ref={b(`m_${m.id}`)} opacity="0">
                <circle r="15" fill="var(--velvet)" stroke="var(--brass-bright)" strokeWidth="2.2" />
                {m.id === "close"
                  ? <path d="M-6 -1l5 5 8-9" fill="none" stroke="#f6efe0" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                  : <path d="M-8 -5.5h16v11h-16zM-8 -5.5l8 6 8-6" fill="none" stroke="#f6efe0" strokeWidth="1.8" strokeLinejoin="round" />}
              </g>
              <text x={out.x + dx} y={out.y + (above ? 18 : 4)} textAnchor={anchor} fontSize={12.5 * fs} fontWeight="700" className="ink">{m.label}</text>
              <text x={out.x + dx} y={out.y + (above ? 18 : 4) + 15 * fs} textAnchor={anchor} fontSize={10.5 * fs} className="mut">{m.sub}</text>
            </g>
          );
        })}

        {/* three guests, so the guarantees can be seen being kept */}
        <line x1={L.laneX0} x2={L.laneX1} y1={L.axisY} y2={L.axisY} stroke="var(--line-strong)" strokeWidth="1.6" />
        {MARKS.map((m) => <g key={m.id}><line x1={laneXOf(L, m.frac)} x2={laneXOf(L, m.frac)} y1={L.axisY - 6} y2={L.axisY + 6} stroke="var(--line-strong)" strokeWidth="1.6" /></g>)}
        <text x={L.laneX0} y={L.axisY - 14} fontSize={10.5 * fs} className="mut" letterSpacing="0.12em">START</text>
        <text x={L.laneX1} y={L.axisY - 14} textAnchor="end" fontSize={10.5 * fs} className="mut" letterSpacing="0.12em">CLOSE</text>
        {LANES.map((ln, li) => (
          <g key={ln.id}>
            <line x1={L.laneX0} x2={L.laneX1} y1={L.laneY(li)} y2={L.laneY(li)} stroke="var(--line)" strokeWidth="1.4" strokeDasharray="2 5" />
            <text x={L.laneX0 - 13} y={L.laneY(li) - 26} fontSize={13 * fs} fontWeight="700" className="ink">{ln.name}<tspan className="mut" fontWeight="400" fontSize={11.5 * fs}>{`  ${ln.note}`}</tspan></text>
            {ln.events.map((e) => (
              <g key={e.k} ref={b(`l${ln.id}_${e.k}`)} opacity="0"><Mail s={e.s} /></g>
            ))}
          </g>
        ))}
      </svg>
    </DiagramFrame>
  );
}
