"use client";
import { AlertTriangle, Check, ShieldCheck } from "lucide-react";
import { useId, useMemo } from "react";
import { actor, type Scene } from "@/components/motion/timeline";
import { useTimelinePlayer, type Chapter } from "@/components/motion/useTimelinePlayer";
import DiagramFrame from "./DiagramFrame";

export interface LiveProbe { id: string; title: string; pass: boolean | null }

const ROWS = [
  { g: "Never over capacity", where: "Engine", how: "One seating function; a party sits only if it fits whole." },
  { g: "At most two reminders", where: "Engine and database", how: "The planner stops at two and the database refuses a third." },
  { g: "At most one clarifying question", where: "Engine and database", how: "Asked once; the database allows only one per guest." },
  { g: "Nobody is emailed after declining", where: "Engine and database", how: "A decliner is flagged, and a database trigger refuses the mail." },
  { g: "One final email", where: "Engine and database", how: "A uniqueness rule in the database refuses a second." },
  { g: "The caterer is never contacted", where: "Database and design", how: "No caterer address exists; a trigger refuses any outside address." },
] as const;

const STEP = 620, FIRST = 1300;
const DURATION = FIRST + ROWS.length * STEP + 700;

function scene(): Scene {
  const sc: Scene = {};
  sc.rim = { d: [[0, 0], [1200, 1, "inOut"]] };
  sc.glow = { o: [[0, 0.1], [FIRST, 0.1], [DURATION - 500, 0.9, "linear"]] };
  ROWS.forEach((_, i) => {
    const t = FIRST + i * STEP;
    sc[`chk${i}`] = actor({ o: [[t, 0], [t + 160, 1, "linear"]] });
    sc[`tick${i}`] = { o: [[0, 0.12], [t, 0.12], [t + 260, 1, "linear"]] };
  });
  return sc;
}

const CHAPTERS: Chapter[] = [
  { id: "shield", at: 0, end: FIRST, title: "The shield is drawn", text: "Six promises, each enforced where a bug in the code could not break it." },
  { id: "checks", at: FIRST, end: FIRST + ROWS.length * STEP, title: "Each guarantee checks itself off", text: "Capacity and reminders in the engine and the database, declines and the final email in the database, the caterer by design." },
  { id: "seal", at: FIRST + ROWS.length * STEP, end: DURATION, title: "Sealed, if the live checks agree", text: "The seal below only closes when the checks this page ran against this server just now all passed." },
];

const DESCRIPTION = "An animated shield. Six guarantees check themselves off in turn: never over capacity, at most two reminders, at most one clarifying question, nobody emailed after declining, one final email, and the caterer is never contacted. The seal at the bottom reflects the live checks this page just made against the server.";

export default function TrustSeal({ probes }: { probes: LiveProbe[] | null }) {
  const uid = useId().replace(/:/g, "");
  const sc = useMemo(scene, []);
  const player = useTimelinePlayer(sc, CHAPTERS);
  const b = player.bind;
  const done = probes ? probes.filter((p) => p.pass === true).length : 0;
  const all = probes ? probes.length : 0;
  const sealed = !!probes && all > 0 && done === all;
  const failed = !!probes && done < all;
  return (
    <DiagramFrame title="The trust seal" description={DESCRIPTION} player={player} chapters={CHAPTERS} kicker="Proof, not promises" footnote="The checkmarks on the left are claims this project backs with tests and database rules. Only the live seal is measured, here and now.">
      <div className="ts">
        <svg className="ts__shield" viewBox="0 0 260 300" role="img" aria-label={sealed ? "A brass shield, sealed: every live check passed" : failed ? "A brass shield, not sealed: a live check did not behave as expected" : "A brass shield"}>
          <defs>
            <radialGradient id={`${uid}-g`} cx="50%" cy="35%" r="70%"><stop offset="0" stopColor="var(--velvet-glow)" /><stop offset="1" stopColor="var(--velvet-deep)" /></radialGradient>
          </defs>
          <path d="M130 12L242 52V142C242 216 192 262 130 290C68 262 18 216 18 142V52Z" fill={`url(#${uid}-g)`} />
          <g ref={b("glow")} opacity="0.1"><path d="M130 12L242 52V142C242 216 192 262 130 290C68 262 18 216 18 142V52Z" fill="color-mix(in srgb, var(--brass-bright) 30%, transparent)" /></g>
          <path ref={b("rim")} d="M130 12L242 52V142C242 216 192 262 130 290C68 262 18 216 18 142V52Z" fill="none" stroke="var(--brass-bright)" strokeWidth="5" strokeLinejoin="round" pathLength="1" strokeDasharray="1" style={{ strokeDashoffset: 1 }} />
          <path d="M130 34L222 66V142C222 204 182 242 130 266C78 242 38 204 38 142V66Z" fill="none" stroke="var(--brass-dim)" strokeWidth="1.5" />
          {ROWS.map((_, i) => {
            const a = ((i * 60) - 90) * Math.PI / 180;
            return <g key={i} ref={b(`chk${i}`)} opacity="0"><circle cx={130 + Math.cos(a) * 62} cy={150 + Math.sin(a) * 62} r="15" fill="var(--attending)" /><path d={`M${130 + Math.cos(a) * 62 - 6.5} ${150 + Math.sin(a) * 62 + 0.5}l4.5 4.8 8.5-9.5`} fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></g>;
          })}
          <circle cx="130" cy="150" r="26" fill="var(--velvet-deep)" stroke="var(--brass)" strokeWidth="2" />
          <path d="M118 150l8 8 16-18" fill="none" stroke={sealed ? "var(--brass-bright)" : "var(--brass-dim)"} strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" style={{ transition: "stroke .6s" }} />
        </svg>
        <div className="ts__side">
          <ol className="ts__list">
            {ROWS.map((r, i) => (
              <li key={r.g} className="ts__row">
                <span ref={b(`tick${i}`) as React.Ref<HTMLSpanElement>} className="ts__tick" aria-hidden="true"><Check size={14} /></span>
                <span><strong>{r.g}.</strong> <span className="ts__where">{r.where}.</span><span className="ts__how"> {r.how}</span></span>
              </li>
            ))}
          </ol>
          <div className={`ts__seal ${sealed ? "is-sealed" : ""} ${failed ? "is-failed" : ""}`} role="status" aria-live="polite" key={sealed ? "s" : failed ? "f" : "w"}>
            {sealed ? <ShieldCheck size={22} aria-hidden="true" /> : failed ? <AlertTriangle size={22} aria-hidden="true" /> : <ShieldCheck size={22} aria-hidden="true" />}
            <span>{!probes ? "Waiting for the live checks…" : sealed ? `Sealed: ${done} of ${all} live checks passed against this server just now.` : `Not sealed: ${done} of ${all} live checks passed. The page shows whatever came back.`}</span>
          </div>
        </div>
      </div>
    </DiagramFrame>
  );
}
