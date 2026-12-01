"use client";
import { useId, useMemo } from "react";
import { useNarrow } from "@/components/motion/hooks";
import { useTimelinePlayer } from "@/components/motion/useTimelinePlayer";
import DiagramFrame from "./DiagramFrame";
import { BUBBLES, CHAPTERS, CHAIRS, GUESTS, HEADCOUNT, REPLY_ORDER, SEATS, SEAT_ORDER, buildScene, bubbleWidth, chairAssignment, chairPos, layoutFor, type Layout } from "./journey-scene";

const CARD: Record<number, { name: string; seats: string; chip: string; vip?: boolean; no?: boolean }> = {
  0: { name: "Asha +1", seats: "2 seats", chip: "Vegetarian" },
  1: { name: "Rohan", seats: "1 seat", chip: "Vegan", vip: true },
  2: { name: "Meera", seats: "1 seat", chip: "Jain" },
  3: { name: "Dev", seats: "0 seats", chip: "Declined", no: true },
  4: { name: "Isha", seats: "1 seat", chip: "No needs" },
};
const SEAT_LABEL: Record<number, string> = { 0: "A", 1: "R", 2: "M", 4: "I" };

const DESCRIPTION = "An animated illustration with made-up names. A roster of five guests slides in, splits into five invitations that fly to the guests, and replies float back as speech bubbles. A reader turns each reply into a tidy card. The cards take seats in a small room, and the final headcount of five is stamped on one ticket and sent to the host.";

function Envelope({ mark }: { mark?: string }) {
  return (
    <>
      <rect x="-16" y="-11" width="32" height="22" rx="3.5" fill="var(--card)" stroke="var(--brass)" strokeWidth="1.8" />
      <path d="M-15 -9l15 10 15-10" fill="none" stroke="var(--brass)" strokeWidth="1.8" strokeLinejoin="round" />
      {mark ? (<><circle cx="13" cy="-10" r="8" fill="var(--velvet)" stroke="var(--brass-bright)" strokeWidth="1.2" /><text x="13" y="-6.5" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#f6efe0">{mark}</text></>) : null}
    </>
  );
}

function Silhouette({ vip }: { vip?: boolean }) {
  return (
    <>
      <circle cx="0" cy="-11" r="10" fill="var(--velvet)" stroke="var(--brass)" strokeWidth="1.8" />
      <path d="M-18 16c0-14 8-20 18-20s18 6 18 20z" fill="var(--velvet)" stroke="var(--brass)" strokeWidth="1.8" strokeLinejoin="round" />
      {vip ? <path d="M-8 -26l4 5 4-7 4 7 4-5-1.5 8h-13z" fill="var(--brass-bright)" /> : null}
    </>
  );
}

function Bubble({ text, tail }: { text: string; tail: "left" | "up" }) {
  const w = bubbleWidth(text);
  return (
    <>
      <rect x={-w / 2} y="-14" width={w} height="28" rx="14" fill="var(--card)" stroke="var(--brass)" strokeWidth="1.6" />
      {tail === "left" ? <path d={`M${-w / 2 + 1} -3 l-9 5 l10 3z`} fill="var(--card)" stroke="var(--brass)" strokeWidth="1.6" strokeLinejoin="round" /> : <path d="M-6 -13 l0 -8 l10 8z" fill="var(--card)" stroke="var(--brass)" strokeWidth="1.6" strokeLinejoin="round" />}
      <rect x={-w / 2 + 2} y="-11" width={w - 4} height="22" rx="11" fill="var(--card)" />
      <text x="0" y="4.2" textAnchor="middle" fontSize="12" fontWeight="500" className="cardtxt">{text}</text>
    </>
  );
}

function Card({ i }: { i: number }) {
  const c = CARD[i]!;
  const tone = c.no ? "var(--declined)" : "var(--attending)";
  const chipW = c.chip.length * 5.6 + 16;
  return (
    <>
      <rect x="-68" y="-27" width="136" height="54" rx="9" fill="var(--card)" stroke={tone} strokeWidth="2.4" />
      <text x="-58" y="-8" fontSize="12.5" fontWeight="700" className="cardtxt">{c.name}</text>
      {c.vip ? <><rect x="-10" y="-19" width="26" height="14" rx="7" fill="var(--brass-bright)" /><text x="3" y="-9" textAnchor="middle" fontSize="8.5" fontWeight="800" fill="var(--ink-on-brass)">VIP</text></> : null}
      <text x="60" y="-8" textAnchor="end" fontSize="10.5" fontWeight="600" fill={c.no ? "var(--on-card-declined)" : "var(--on-card-attending)"}>{c.seats}</text>
      <rect x="-58" y="3" width={chipW} height="17" rx="8.5" fill={c.no ? "var(--declined-bg)" : "var(--attending-bg)"} stroke={tone} strokeWidth="1" />
      <text x={-58 + chipW / 2} y="15" textAnchor="middle" fontSize="9.5" fontWeight="600" className="cardtxt">{c.chip}</text>
    </>
  );
}

function Chair({ L, k }: { L: Layout; k: number }) {
  const p = chairPos(L, k);
  return (
    <g transform={`translate(${p.x} ${p.y}) rotate(${p.angle})`} fill="none" stroke="var(--line-strong)" strokeWidth="1.8" strokeLinecap="round">
      <rect x="-9" y="-6" width="18" height="14" rx="4" fill="color-mix(in srgb, var(--bg-sunken) 70%, transparent)" /><path d="M-9 -10 Q0 -17 9 -10" />
    </g>
  );
}

export default function InvitationJourney() {
  const narrow = useNarrow(640);
  const kind = narrow ? "tall" : "wide";
  return <Journey key={kind} kind={kind} />;
}

function Journey({ kind }: { kind: "wide" | "tall" }) {
  const uid = useId().replace(/:/g, "");
  const L = useMemo(() => layoutFor(kind), [kind]);
  const scene = useMemo(() => buildScene(L), [L]);
  const player = useTimelinePlayer(scene, CHAPTERS);
  const b = player.bind;
  const assign = chairAssignment();
  const tail = kind === "wide" ? "left" : "up";
  const fs = kind === "wide" ? 1 : 1.12;
  const tk = L.ticket.from;
  return (
    <DiagramFrame title="The journey of an invitation" description={DESCRIPTION} player={player} chapters={CHAPTERS} kicker="The journey of an invitation" footnote="An illustration with made-up names, drawn to show the order of events. Your own events do exactly this, with your own guests.">
      <svg className="dg__svg" viewBox={`0 0 ${L.W} ${L.H}`} role="img" aria-label={DESCRIPTION}>
        <defs>
          <linearGradient id={`${uid}-floor`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--floor-2)" /><stop offset="1" stopColor="var(--floor)" /></linearGradient>
          <radialGradient id={`${uid}-table`} cx="40%" cy="35%" r="75%"><stop offset="0" stopColor="var(--velvet-glow)" /><stop offset="1" stopColor="var(--table-fill)" /></radialGradient>
        </defs>

        {/* the room, drawn first so everything flies over it */}
        <rect x={L.room.x - L.chairR - 30} y={L.room.y - L.chairR - 42} width={(L.chairR + 30) * 2} height={(L.chairR + 30) * 2 + 12} rx="14" fill={`url(#${uid}-floor)`} stroke="var(--brass-dim)" strokeWidth="1.2" />
        <text x={L.room.x} y={L.room.y - L.chairR - 26} textAnchor="middle" fontSize={10.5 * fs} className="mut" letterSpacing="0.12em">THE ROOM · {CHAIRS} CHAIRS</text>
        <circle cx={L.room.x} cy={L.room.y} r={L.roomR} fill={`url(#${uid}-table)`} stroke="var(--table-stroke)" strokeWidth="2" />
        {Array.from({ length: CHAIRS }, (_, k) => <Chair key={k} L={L} k={k} />)}

        {/* the roster sheet */}
        <g ref={b("sheet")}>
          <rect x="-65" y="-95" width="130" height="190" rx="8" fill="var(--card)" stroke="var(--brass)" strokeWidth="2.2" />
          <rect x="-65" y="-95" width="130" height="26" rx="8" fill="var(--attending)" />
          <rect x="-65" y="-80" width="130" height="11" fill="var(--attending)" />
          <text x="0" y="-77" textAnchor="middle" fontSize="12.5" fontWeight="700" fill="#fff">guests.xlsx</text>
          {GUESTS.map((n, i) => (
            <g key={n}>
              <line x1="-65" x2="65" y1={-60 + i * 30} y2={-60 + i * 30} stroke="var(--card-line)" />
              <text x="-54" y={-43 + i * 30} fontSize="12" fontWeight="500" className="cardtxt">{n}</text>
              <rect x="22" y={-50 + i * 30} width="30" height="7" rx="3.5" fill="var(--card-line)" />
              <g ref={b(`row${i}`)}><rect x="-62" y={-58 + i * 30} width="124" height="26" rx="4" fill="var(--brass-bright)" opacity="0.38" /></g>
            </g>
          ))}
        </g>

        {/* guests */}
        {GUESTS.map((n, i) => {
          const lb = L.label(i);
          return (
            <g key={n}>
              <g ref={b(`g${i}`)}><Silhouette vip={i === 1} /></g>
              <text x={lb.x} y={lb.y} textAnchor={lb.anchor} fontSize={12.5 * fs} fontWeight="600" className="ink">{n}</text>
            </g>
          );
        })}

        {/* invitations, the question and the reminder */}
        {GUESTS.map((n, i) => <g key={n} ref={b(`env${i}`)}><Envelope /></g>)}
        <g ref={b("envQ")}><Envelope mark="?" /></g>
        <g ref={b("envR")}><Envelope mark="1" /></g>

        {/* the reader */}
        <g ref={b("reader")}>
          <rect x="-36" y="-36" width="72" height="72" rx="18" fill="var(--velvet)" stroke="var(--brass)" strokeWidth="2.4" />
          <circle cx="-4" cy="-4" r="13" fill="none" stroke="var(--brass-bright)" strokeWidth="3" />
          <path d="M6 6l12 12" stroke="var(--brass-bright)" strokeWidth="4" strokeLinecap="round" />
          <path d="M-10 -4c3-5 11-5 14 0" fill="none" stroke="#f6efe0" strokeWidth="1.6" strokeLinecap="round" opacity="0.8" />
        </g>
        {kind === "wide" ? (
          <>
            <text x={L.reader.x} y={L.reader.y + 58} textAnchor="middle" fontSize="10.5" className="mut" letterSpacing="0.1em">GEMINI READS</text>
            <text x={L.reader.x} y={L.reader.y + 72} textAnchor="middle" fontSize="10.5" className="mut" letterSpacing="0.1em">CODE DECIDES</text>
          </>
        ) : (
          <>
            <text x={L.reader.x + 46} y={L.reader.y - 2} fontSize="11.5" className="mut" letterSpacing="0.08em">GEMINI READS</text>
            <text x={L.reader.x + 46} y={L.reader.y + 14} fontSize="11.5" className="mut" letterSpacing="0.08em">CODE DECIDES</text>
          </>
        )}

        {/* replies */}
        {BUBBLES.map((bb) => { const p = L.bubble(bb.guest, bubbleWidth(bb.text)); return <g key={bb.id} ref={b(bb.id)} transform={`translate(${p.x} ${p.y})`} opacity="0"><Bubble text={bb.text} tail={tail} /></g>; })}

        {/* cards */}
        {REPLY_ORDER.map((gi) => <g key={gi} ref={b(`card${gi}`)} opacity="0"><Card i={gi} /></g>)}

        {/* seated people */}
        {assign.map(([gi, k], n) => {
          const p = chairPos(L, k);
          const first = assign.findIndex(([g]) => g === gi) === n;
          const id = `seat${gi}_${n - assign.findIndex(([g]) => g === gi)}`;
          return (
            <g key={id} ref={b(id)} transform={`translate(${p.x} ${p.y})`} opacity="0">
              <circle r="11.5" fill="var(--card)" stroke={gi === 1 ? "var(--brass-bright)" : "var(--attending)"} strokeWidth={gi === 1 ? 3 : 2.6} strokeDasharray={first ? undefined : "4 2.5"} />
              <text y="4" textAnchor="middle" fontSize="11" fontWeight="700" className="cardtxt">{first ? SEAT_LABEL[gi] : "+1"}</text>
            </g>
          );
        })}

        {/* status marks beside the guests (appear as each reply is read) */}
        {GUESTS.map((n, i) => {
          const g = L.guests[i]!;
          const gx = g.x + (kind === "wide" ? 20 : 20), gy = g.y - 22;
          return i === 3 ? (
            <g key={n} ref={b("no3")} transform={`translate(${gx} ${gy})`} opacity="0"><circle r="8.5" fill="var(--declined)" /><path d="M-3.4 -3.4l6.8 6.8M3.4 -3.4l-6.8 6.8" stroke="#fff" strokeWidth="2" strokeLinecap="round" /></g>
          ) : (
            <g key={n} ref={b(`ok${i}`)} transform={`translate(${gx} ${gy})`} opacity="0"><circle r="8.5" fill="var(--attending)" /><path d="M-3.8 0.4l2.6 2.8 5-5.6" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></g>
          );
        })}

        {/* the ticket, stamped, then delivered to the host */}
        <g ref={b("ticket")} opacity="0">
          <path d="M-52 -34h104a6 6 0 016 6v20a7 7 0 000 14v20a6 6 0 01-6 6h-104a6 6 0 01-6-6v-20a7 7 0 000-14v-20a6 6 0 016-6z" fill="var(--card)" stroke="var(--brass)" strokeWidth="2.2" />
          <line x1="-30" x2="-30" y1="-30" y2="30" stroke="var(--brass-dim)" strokeDasharray="3 4" />
          <text x="14" y="-14" textAnchor="middle" fontSize="9.5" fontWeight="700" letterSpacing="0.16em" fill="var(--on-card-pending)">HEADCOUNT</text>
          <text x="14" y="20" textAnchor="middle" fontSize="36" fontWeight="700" className="disp cardtxt"><tspan ref={b("tv")}>0</tspan></text>
          <text x="-42" y="4" textAnchor="middle" fontSize="9" fontWeight="700" fill="var(--velvet)" transform="rotate(-90 -42 4)" letterSpacing="0.1em">FINAL</text>
          <g ref={b("stamp")} opacity="0"><circle r="21" fill="none" stroke="var(--velvet)" strokeWidth="2.4" strokeDasharray="3 2" /><text y="4" textAnchor="middle" fontSize="11" fontWeight="800" fill="var(--velvet)" letterSpacing="0.06em">SENT</text></g>
        </g>
        <g ref={b("host")}>
          <circle r="24" fill="var(--velvet)" stroke="var(--brass)" strokeWidth="2.4" />
          <circle cx="0" cy="-5" r="7" fill="#f6efe0" />
          <path d="M-13 14c0-8 6-12 13-12s13 4 13 12z" fill="#f6efe0" />
        </g>
        <text x={L.host.x} y={L.host.y + 42} textAnchor="middle" fontSize={11 * fs} className="mut" letterSpacing="0.14em">THE HOST</text>
        {Array.from({ length: 8 }, (_, i) => <circle key={i} ref={b(`sp${i}`)} r="3" fill="var(--brass-bright)" opacity="0" />)}

        {/* station labels */}
        <text x={L.sheet.x} y={kind === "wide" ? L.H - 14 : 8 + 118 * L.sheet.s} textAnchor="middle" fontSize={11 * fs} className="mut" letterSpacing="0.14em" opacity={kind === "wide" ? 1 : 0}>YOUR ROSTER</text>
        {kind === "wide" ? (
          <>
            <text x="300" y={L.H - 14} textAnchor="middle" fontSize="11" className="mut" letterSpacing="0.14em">YOUR GUESTS</text>
            <text x="745" y={L.H - 14} textAnchor="middle" fontSize="11" className="mut" letterSpacing="0.14em">TIDY CARDS</text>
          </>
        ) : (
          <text x="112" y={L.cards[0]!.y - 40} textAnchor="middle" fontSize="12" className="mut" letterSpacing="0.14em">TIDY CARDS</text>
        )}
        <title>{`Final headcount ${HEADCOUNT}, seats ${SEAT_ORDER.map((g) => `${GUESTS[g]} ${SEATS[g]}`).join(", ")}`}</title>
      </svg>
    </DiagramFrame>
  );
}
