"use client";
import { memo } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, Crown, Hourglass, MailX, X as XIcon } from "lucide-react";
import type { GuestRow } from "@/lib/types";
import { METRICS, type Chair, type Density, type RoomLayout } from "./geometry";
import { DietGlyph } from "./DietIcon";
import { STATUS, firstName, initials, shortName } from "./labels";

export type ChairKind = "empty" | "held" | "guest" | "plus";
export interface ChairItem {
  chair: Chair;
  /** Chair index in the venue (stable). */
  key: number;
  kind: ChairKind;
  row?: GuestRow;
  /** 0 for the guest, 1.. for plus-ones. */
  slot?: number;
  partySize?: number;
  /** Entrance style when this card has just appeared. */
  fresh?: "join" | "promoted" | null;
  /** Event-night check-in: this person has arrived (closed runs only). */
  here?: boolean;
}

const STATUS_ICON = { ATTENDING: Check, DECLINED: XIcon, WAITLISTED: Hourglass, NO_REPLY: MailX } as const;
const MAX_CHIPS_FULL = 5;

function EmptyChair({ angle, small }: { angle?: number; small: boolean }) {
  const s = small ? 0.78 : 1;
  return (
    <g transform={`rotate(${(angle ?? -90) + 90}) scale(${s})`} fill="none" stroke="var(--line-strong)" strokeWidth={1.6} strokeLinecap="round" style={{ opacity: 0.9 }}>
      <rect x={-9} y={-7} width={18} height={15} rx={4} />
      <path d="M-9 -10 Q0 -17 9 -10" />
    </g>
  );
}

function Held({ density }: { density: Density }) {
  if (density === "compact")
    return (
      <g>
        <circle r={20} fill="rgba(201,162,75,0.10)" stroke="var(--brass-bright)" strokeWidth={2} strokeDasharray="4 3.5" />
        <Crown x={-8} y={-8} width={16} height={16} color="var(--brass-bright)" strokeWidth={2} />
      </g>
    );
  return (
    <g>
      <rect x={-34} y={-22} width={68} height={44} rx={9} fill="rgba(201,162,75,0.10)" stroke="var(--brass-bright)" strokeWidth={2} strokeDasharray="5 4" />
      <Crown x={-9} y={-16} width={18} height={18} color="var(--brass-bright)" strokeWidth={2} />
      <text y={16} textAnchor="middle" fontSize={9} fontWeight={700} style={{ fill: "var(--brass-bright)", letterSpacing: "0.04em" }}>HELD · VIP</text>
    </g>
  );
}

function DietRow({ row, y, x0 }: { row: GuestRow; y: number; x0: number }) {
  const labels = row.dietary.map((d) => d.label);
  const shown = labels.slice(0, MAX_CHIPS_FULL - (labels.length > MAX_CHIPS_FULL ? 1 : 0));
  const extra = labels.length - shown.length;
  return (
    <g>
      {shown.map((l, i) => (
        <g key={l + i}>
          <rect x={x0 + i * 15.5} y={y} width={14} height={14} rx={4} style={{ fill: "var(--ivory-dim)", stroke: "var(--card-line)" }} />
          <DietGlyph label={l} x={x0 + i * 15.5 + 1.5} y={y + 1.5} size={11} color="var(--card-text)" />
        </g>
      ))}
      {extra > 0 && (
        <text x={x0 + shown.length * 15.5 + 1} y={y + 11} fontSize={9} fontWeight={700} style={{ fill: "var(--card-muted)" }}>+{extra}</text>
      )}
    </g>
  );
}

function CardFull({ row, plus, slot, partySize, highlight, here }: { row: GuestRow; plus: boolean; slot: number; partySize: number; highlight: boolean; here: boolean }) {
  const st = STATUS[row.status];
  const Ic = STATUS_ICON[row.status];
  const word = row.status === "WAITLISTED" && row.waitlistPosition ? `Waitlisted #${row.waitlistPosition}` : here ? "Arrived" : st.word;
  return (
    <g>
      {highlight && <rect x={-52} y={-32} width={104} height={64} rx={12} fill="none" stroke="var(--focus)" strokeWidth={3} />}
      {here && <rect className="stg-here-ring" x={-51} y={-31} width={102} height={62} rx={12} fill="none" stroke="var(--brass-bright)" strokeWidth={3.2} />}
      <rect x={-48} y={-28} width={96} height={56} rx={9} style={{ fill: "var(--card)", stroke: plus ? "var(--brass)" : "var(--card-line)", filter: "drop-shadow(0 2px 3px rgba(0,0,0,0.35))" }} strokeWidth={plus ? 1.6 : 1} strokeDasharray={plus ? "4 3" : undefined} />
      <circle cx={-30} cy={-7} r={12.5} style={{ fill: st.tint, stroke: st.ring }} strokeWidth={3} />
      <text x={-30} y={-3.6} textAnchor="middle" fontSize={plus ? 10 : 9.5} fontWeight={700} style={{ fill: "var(--card-text)" }}>{plus ? "+1" : initials(row.name)}</text>
      {plus ? (
        <>
          <text x={-13} y={-10} fontSize={8.5} style={{ fill: "var(--card-muted)" }}>Guest of</text>
          <text x={-13} y={1} fontSize={10.5} fontWeight={600} style={{ fill: "var(--card-text)" }}>{shortName(firstName(row.name), 9)}</text>
        </>
      ) : (
        <text x={-13} y={-4} fontSize={10.5} fontWeight={600} style={{ fill: "var(--card-text)" }}>{shortName(row.name, 10)}</text>
      )}
      <Ic x={-13} y={plus ? 5 : 2} width={10} height={10} strokeWidth={3} style={{ color: st.ink }} />
      <text x={0} y={plus ? 13.5 : 10.5} fontSize={8.5} fontWeight={600} style={{ fill: st.ink }}>{plus ? (here ? "Arrived" : "Attending") : word}</text>
      {!plus && row.dietary.length > 0 && <DietRow row={row} y={13} x0={-42} />}
      {!plus && row.vip && (
        <g>
          <circle cx={42} cy={-26} r={9} style={{ fill: "var(--brass-bright)", stroke: "var(--card)" }} strokeWidth={2} />
          <Crown x={37} y={-31} width={10} height={10} strokeWidth={2.4} style={{ color: "var(--ink-on-brass)" }} />
        </g>
      )}
      {!plus && partySize > 1 && (
        <g>
          <rect x={14} y={-35} width={24} height={13} rx={6.5} style={{ fill: "var(--card)", stroke: "var(--brass)" }} strokeWidth={1.4} />
          <text x={26} y={-25.2} textAnchor="middle" fontSize={8.5} fontWeight={700} style={{ fill: "var(--card-text)" }}>+{partySize - 1}</text>
        </g>
      )}
      {here && (
        <g className="stg-here-mark" data-testid="stage-here-mark">
          <circle cx={45} cy={26} r={9} style={{ fill: "var(--brass-bright)", stroke: "var(--card)" }} strokeWidth={2} />
          <Check x={40.5} y={21.5} width={9} height={9} strokeWidth={3.6} style={{ color: "var(--ink-on-brass)" }} />
        </g>
      )}
      {slot > 0 && null}
    </g>
  );
}

function CardCompact({ row, plus, partySize, highlight, here }: { row: GuestRow; plus: boolean; partySize: number; highlight: boolean; here: boolean }) {
  const st = STATUS[row.status];
  const Ic = STATUS_ICON[row.status];
  return (
    <g>
      {highlight && <circle r={25} fill="none" stroke="var(--focus)" strokeWidth={3} />}
      {here && <circle className="stg-here-ring" r={23.5} fill="none" stroke="var(--brass-bright)" strokeWidth={3.4} />}
      <circle r={19} style={{ fill: "var(--card)", stroke: st.ring, filter: "drop-shadow(0 2px 2px rgba(0,0,0,0.35))" }} strokeWidth={3.5} strokeDasharray={plus ? "5 3" : undefined} />
      <text y={4} textAnchor="middle" fontSize={11} fontWeight={700} style={{ fill: "var(--card-text)" }}>{plus ? "+1" : initials(row.name)}</text>
      <circle cx={14} cy={14} r={7.5} style={{ fill: here ? "var(--brass-bright)" : st.ring, stroke: "var(--card)" }} strokeWidth={1.5} className={here ? "stg-here-mark" : undefined} />
      <Ic x={10} y={10} width={8} height={8} strokeWidth={3.4} style={{ color: here ? "var(--ink-on-brass)" : "#fff" }} />
      {!plus && row.vip && (
        <g>
          <circle cx={14} cy={-14} r={7.5} style={{ fill: "var(--brass-bright)", stroke: "var(--card)" }} strokeWidth={1.5} />
          <Crown x={10} y={-18} width={8} height={8} strokeWidth={2.6} style={{ color: "var(--ink-on-brass)" }} />
        </g>
      )}
      {!plus && partySize > 1 && (
        <g>
          <rect x={-26} y={7} width={19} height={11} rx={5.5} style={{ fill: "var(--card)", stroke: "var(--brass)" }} strokeWidth={1.2} />
          <text x={-16.5} y={15.6} textAnchor="middle" fontSize={8} fontWeight={700} style={{ fill: "var(--card-text)" }}>+{partySize - 1}</text>
        </g>
      )}
      {!plus && row.dietary.length > 0 && (
        <g>
          <circle cx={-14} cy={-14} r={7.5} style={{ fill: "var(--ivory-dim)", stroke: "var(--card-text)" }} strokeWidth={1} />
          <text x={-14} y={-11} textAnchor="middle" fontSize={8.5} fontWeight={700} style={{ fill: "var(--card-text)" }}>{row.dietary.length}</text>
        </g>
      )}
    </g>
  );
}

interface ChairViewProps {
  item: ChairItem;
  density: Density;
  highlight: boolean;
  reduced: boolean;
  delayMs: number;
  /** Used only on first paint of a view that already has people in it. */
  settle: boolean;
}

const Chair = memo(function Chair({ item, density, highlight, reduced, delayMs, settle }: ChairViewProps) {
  const { chair, kind, row } = item;
  const occupied = (kind === "guest" || kind === "plus") && !!row;
  const ease = reduced ? { duration: 0 } : { type: "spring" as const, stiffness: 150, damping: 20, mass: 0.9 };
  const freshStart = item.fresh === "promoted" ? { opacity: 0, y: 28, scale: 0.8 } : item.fresh === "join" ? { opacity: 0, y: 26, scale: 0.82 } : { opacity: 1, y: 0, scale: 1 };
  const cardKey = row ? `${row.guestId}:${item.slot}` : "none";
  return (
    <motion.g
      initial={{ x: chair.x, y: chair.y, opacity: settle ? 0 : 1 }}
      animate={{ x: chair.x, y: chair.y, opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: reduced ? 0 : 0.25 } }}
      transition={{ ...ease, opacity: { duration: reduced ? 0 : 0.35, delay: settle && !reduced ? delayMs / 1000 : 0 } }}
      data-chair={item.key}
    >
      <g style={{ opacity: occupied || kind === "held" ? 0 : 1, transition: "opacity .35s" }}>
        <EmptyChair angle={chair.angle} small={density === "compact"} />
      </g>
      {kind === "held" && <Held density={density} />}
      <AnimatePresence initial={false}>
        {occupied && row && (
          <motion.g
            key={cardKey}
            initial={freshStart}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, scale: 0.88, transition: { duration: reduced ? 0 : 0.35 } }}
            transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 190, damping: 17, delay: item.fresh === "promoted" ? 1.0 : 0 }}
            style={{ transformBox: "fill-box", transformOrigin: "center" }}
          >
            {density === "full" ? (
              <CardFull row={row} plus={kind === "plus"} slot={item.slot ?? 0} partySize={item.partySize ?? 1} highlight={highlight} here={item.here === true} />
            ) : (
              <CardCompact row={row} plus={kind === "plus"} partySize={item.partySize ?? 1} highlight={highlight} here={item.here === true} />
            )}
          </motion.g>
        )}
      </AnimatePresence>
    </motion.g>
  );
});

export interface RoomSvgProps {
  layout: RoomLayout;
  items: ChairItem[];
  occupiedPerGroup: number[];
  highlightKey: number | null;
  reduced: boolean;
  label: string;
  describedBy: string;
  first: boolean;
}

export default function RoomSvg({ layout, items, occupiedPerGroup, highlightKey, reduced, label, describedBy, first }: RoomSvgProps) {
  const m = METRICS[layout.density];
  return (
    <svg
      role="img"
      aria-label={label}
      aria-describedby={describedBy}
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      width="100%"
      height="100%"
      preserveAspectRatio="xMidYMid meet"
      style={{ display: "block", fontFamily: "var(--font-body)" }}
      data-testid="room-svg"
    >
      <defs>
        <radialGradient id="cc-floor" cx="50%" cy="100%" r="90%">
          <stop offset="0" stopColor="var(--floor-2)" />
          <stop offset="1" stopColor="var(--floor)" />
        </radialGradient>
        <radialGradient id="cc-table" cx="40%" cy="35%" r="75%">
          <stop offset="0" stopColor="var(--velvet-glow)" stopOpacity="0.9" />
          <stop offset="1" stopColor="var(--table-fill)" />
        </radialGradient>
      </defs>
      <rect width={layout.width} height={layout.height} fill="url(#cc-floor)" />
      {layout.groups.map((g) =>
        g.kind === "table" ? (
          <g key={`t${g.index}`} aria-hidden="true">
            <circle cx={g.cx} cy={g.cy} r={g.r} fill="url(#cc-table)" style={{ stroke: "var(--table-stroke)" }} strokeWidth={2} />
            <circle cx={g.cx} cy={g.cy} r={g.r - 6} fill="none" style={{ stroke: "var(--brass)" }} strokeWidth={0.8} opacity={0.5} />
            <text x={g.cx} y={g.cy + (layout.density === "full" ? -2 : 3)} textAnchor="middle" fontSize={layout.density === "full" ? 17 : 12} style={{ fill: "var(--ivory)", fontFamily: "var(--font-display)", fontWeight: 600 }}>
              {layout.density === "full" ? g.label : `T${g.index + 1}`}
            </text>
            {layout.density === "full" && (
              <text x={g.cx} y={g.cy + 15} textAnchor="middle" fontSize={11} style={{ fill: "var(--ivory-dim)" }}>
                {occupiedPerGroup[g.index] ?? 0} of {g.seats} seats
              </text>
            )}
          </g>
        ) : (
          <g key={`r${g.index}`} aria-hidden="true">
            <text x={g.x} y={g.y + 5} textAnchor="middle" fontSize={layout.density === "full" ? 15 : 11} style={{ fill: "var(--brass-bright)", fontFamily: "var(--font-display)", fontWeight: 600 }}>{g.label}</text>
            <line x1={g.x + 14} x2={layout.width - m.padX} y1={g.y + m.rowH / 2} y2={g.y + m.rowH / 2} style={{ stroke: "var(--line)" }} strokeWidth={0.6} opacity={0.5} />
          </g>
        ),
      )}
      <AnimatePresence initial={false}>
        {items.map((it, i) => (
          <Chair key={it.key} item={it} density={layout.density} highlight={highlightKey === it.key} reduced={reduced} delayMs={Math.min(i * 12, 600)} settle={first} />
        ))}
      </AnimatePresence>
    </svg>
  );
}
