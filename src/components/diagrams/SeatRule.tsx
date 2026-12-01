"use client";
import { RotateCcw } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useNarrow } from "@/components/motion/hooks";
import { useTimelinePlayer } from "@/components/motion/useTimelinePlayer";
import DiagramFrame from "./DiagramFrame";
import { MINI_PARTIES, PARTIES, buildSeatScene, planSeats, seatChapters, seatLayout, type DemoParty, type SeatLayout, type SeatPlan } from "./seat-scene";

const initial = (p: DemoParty) => p.name.trim()[0]!.toUpperCase();

function describe(parties: readonly DemoParty[], plan: SeatPlan, capacity: number): string {
  const seatedNames = plan.walk.filter((p) => plan.seated.has(p.id)).map((p) => `${p.name} (${p.seats})`);
  const waiting = plan.walk.filter((p) => !plan.seated.has(p.id)).map((p) => `${p.name} (${p.seats})`);
  return `With ${capacity} seats, ${plan.used} are used. Seated, in the order the rule walked the list: ${seatedNames.join(", ") || "nobody"}. ${waiting.length ? `Waiting in the wings: ${waiting.join(", ")}.` : "Nobody is waiting."}`;
}

function Chair({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`} fill="none" stroke="var(--line-strong)" strokeWidth="1.6" strokeLinecap="round">
      <rect x="-9" y="-6" width="18" height="14" rx="4" fill="color-mix(in srgb, var(--bg-sunken) 70%, transparent)" /><path d="M-9 -10 Q0 -17 9 -10" />
    </g>
  );
}

function Seats({ parties, capacity, scale, narrow, compact }: { parties: readonly DemoParty[]; capacity: number; scale: number; narrow: boolean; compact: boolean }) {
  const uid = useId().replace(/:/g, "");
  const kind = narrow ? "tall" : "wide";
  const L: SeatLayout = useMemo(() => seatLayout(kind, parties.length, capacity), [kind, parties.length, capacity]);
  const plan = useMemo(() => planSeats(parties, capacity), [parties, capacity]);
  const { scene } = useMemo(() => buildSeatScene(plan, L, scale), [plan, L, scale]);
  const chapters = useMemo(() => seatChapters(scale), [scale]);
  const player = useTimelinePlayer(scene, chapters);
  const b = player.bind;
  const text = describe(parties, plan, capacity);
  const sz = kind === "wide" ? 1 : 1.04;
  return (
    <DiagramFrame title="The rule of seats" description={text} player={player} chapters={chapters} kicker="The rule of seats" footnote="Run live by the same seating function the engine uses. Names are made up." compactControls={compact}>
      <svg className="dg__svg" viewBox={`0 0 ${L.W} ${L.H}`} role="img" aria-label={`The rule of seats, animated. ${text}`}>
        <text x={L.queueLabel.x} y={L.queueLabel.y} fontSize={11 * sz} className="mut" letterSpacing="0.14em">THE QUEUE</text>
        <rect x={L.roomFrame.x} y={L.roomFrame.y} width={L.roomFrame.w} height={L.roomFrame.h} rx="12" fill="var(--floor)" stroke="var(--brass-dim)" strokeWidth="1.2" />
        <text x={L.roomLabel.x} y={L.roomLabel.y} fontSize={11 * sz} className="mut" letterSpacing="0.12em">THE ROOM · {capacity} SEATS</text>
        <rect x={L.wingFrame.x} y={L.wingFrame.y} width={L.wingFrame.w} height={L.wingFrame.h} rx="12" fill="var(--waitlist-bg)" stroke="var(--waitlist)" strokeWidth="1.2" strokeDasharray="5 4" />
        <text x={L.wingLabel.x} y={L.wingLabel.y} fontSize={11 * sz} className="mut" letterSpacing="0.12em">IN THE WINGS</text>
        {Array.from({ length: capacity }, (_, k) => { const c = L.chair(k); return <Chair key={k} x={c.x} y={c.y} />; })}

        {plan.replyOrder.map((p) => (
          <g key={p.id} ref={b(`p_${p.id}`)} opacity="0">
            <rect x={-L.card.w / 2} y={-L.card.h / 2} width={L.card.w} height={L.card.h} rx="10" fill="var(--card)" stroke="var(--card-line)" strokeWidth="1.4" />
            <g ref={b(`ok_${p.id}`)} opacity="0"><rect x={-L.card.w / 2} y={-L.card.h / 2} width={L.card.w} height={L.card.h} rx="10" fill="none" stroke="var(--attending)" strokeWidth="2.6" /></g>
            <g ref={b(`no_${p.id}`)} opacity="0"><rect x={-L.card.w / 2} y={-L.card.h / 2} width={L.card.w} height={L.card.h} rx="10" fill="var(--waitlist-bg)" stroke="var(--waitlist)" strokeWidth="2.6" /></g>
            {p.vip ? <path d={`M${-L.card.w / 2 + 10} 4l2-9 5 5 4-7 4 7 5-5 2 9z`} fill="var(--brass-bright)" /> : null}
            <text x={-L.card.w / 2 + (p.vip ? 40 : 14)} y="4.5" fontSize="12.5" fontWeight="650" className="cardtxt">{p.name}</text>
            <text x={L.card.w / 2 - 12} y="4.5" textAnchor="end" fontSize="11.5" fontWeight="700" fill="var(--on-card-pending)">{p.seats} {p.seats === 1 ? "seat" : "seats"}</text>
          </g>
        ))}

        {plan.replyOrder.flatMap((p) => Array.from({ length: p.seats }, (_, i) => {
          if (!plan.seated.has(p.id)) return null;
          return (
            <g key={`${p.id}${i}`} ref={b(`tok_${p.id}_${i}`)} opacity="0">
              <circle r="11.5" fill="var(--card)" stroke={p.vip ? "var(--brass-bright)" : "var(--attending)"} strokeWidth={p.vip ? 3 : 2.6} />
              <text y="4" textAnchor="middle" fontSize="11" fontWeight="700" className="cardtxt">{initial(p)}</text>
            </g>
          );
        }))}

        <g ref={b("result")} opacity="0">
          <text x={L.roomFrame.x + L.roomFrame.w / 2} y={L.roomFrame.y + L.roomFrame.h + 18} textAnchor="middle" fontSize={12.5 * sz} fontWeight="700" className="brass">{plan.used} of {capacity} seats used{plan.walk.length - plan.seated.size > 0 ? ` · ${plan.walk.length - plan.seated.size} waiting` : ""}</text>
        </g>
        <title id={`${uid}-t`}>{text}</title>
      </svg>
    </DiagramFrame>
  );
}

/**
 * The full explainer (with a real capacity slider) or the small landing version. Moving the slider re-runs the rule and
 * replays a quick version of the story; "Replay the full story" plays it slowly again.
 */
export default function SeatRule({ compact = false }: { compact?: boolean }) {
  const narrow = useNarrow(640);
  const parties = compact ? MINI_PARTIES : PARTIES;
  const [capacity, setCapacity] = useState(compact ? 6 : 10);
  const [quick, setQuick] = useState(false);
  const [run, setRun] = useState(0);
  const total = parties.reduce((n, p) => n + p.seats, 0);
  const max = Math.max(8, total + 2);
  const id = useId();
  return (
    <div className="dg-seat">
      <div className="dg-seat__ctl">
        <label htmlFor={`${id}-cap`} className="dg-seat__lab">Seats in the room: <strong>{capacity}</strong> <span className="dg-seat__sub">({total} seats asked for)</span></label>
        <input id={`${id}-cap`} className="dg__scrub dg-seat__range" type="range" min={compact ? 3 : 4} max={max} step={1} value={capacity} onChange={(e) => { setQuick(true); setCapacity(Number(e.target.value)); }} aria-describedby={`${id}-hint`} />
        <button type="button" className="dg__btn" onClick={() => { setQuick(false); setRun((r) => r + 1); }}><RotateCcw size={16} aria-hidden="true" /> Replay the full story</button>
        <p id={`${id}-hint`} className="sr-only">Moving this slider runs the real seating rule again for that many seats.</p>
      </div>
      <Seats key={`${narrow}-${capacity}-${quick}-${run}`} parties={parties} capacity={capacity} scale={quick ? 0.22 : 1} narrow={narrow} compact={compact} />
    </div>
  );
}
