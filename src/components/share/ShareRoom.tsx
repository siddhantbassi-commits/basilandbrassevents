"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Crown } from "lucide-react";
import type { ShareView } from "@/lib/share/types";
import { METRICS, layoutRoom, pickDensity } from "@/components/stage/geometry";
import { assignSeats, heldChairs, ownersOf, type Placement } from "@/components/stage/seats";
import { initials, shortName } from "@/components/stage/labels";
import { DietGlyph } from "@/components/stage/DietIcon";

const MAX_DRAWN = 600;

function EmptyChair({ angle }: { angle?: number }) {
  return (
    <g transform={`rotate(${(angle ?? -90) + 90})`} fill="none" stroke="var(--line-strong)" strokeWidth={1.6} strokeLinecap="round" style={{ opacity: 0.9 }}>
      <rect x={-9} y={-7} width={18} height={15} rx={4} />
      <path d="M-9 -10 Q0 -17 9 -10" />
    </g>
  );
}

/** A lightweight, read-only drawing of the room: chairs and guest cards, the way the host's Stage looks. */
export default function ShareRoom({ view }: { view: ShareView }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [availW, setAvailW] = useState(1000);
  const prev = useRef<Placement | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const read = () => setAvailW(Math.max(280, Math.round(el.clientWidth)));
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const capacity = view.capacity;
  const seated = useMemo(() => view.guests.filter((g) => g.status === "ATTENDING" && g.seats > 0), [view.guests]);
  const byId = useMemo(() => new Map(view.guests.map((g) => [g.id, g])), [view.guests]);
  // The array arrives in seating order, so the position in it is the order; the server sends no timestamps.
  const placement = useMemo(
    () => assignSeats(prev.current, seated.map((g, i) => ({ guestId: g.id, seats: g.seats, vip: g.vip, decidedAt: i, idx: i + 1 })), capacity),
    [seated, capacity],
  );
  useEffect(() => { prev.current = placement; }, [placement]);
  const owners = useMemo(() => ownersOf(placement), [placement]);
  const silentVips = view.phase === "OPEN" ? view.guests.filter((g) => g.vip && g.status === "NO_REPLY").length : 0;
  const held = useMemo(() => new Set(heldChairs(owners, Math.min(capacity, MAX_DRAWN), silentVips)), [owners, capacity, silentVips]);

  const tooBig = capacity > MAX_DRAWN;
  const density = pickDensity(capacity);
  const layout = useMemo(() => layoutRoom(tooBig ? 0 : capacity, "tables", density, availW), [tooBig, capacity, density, availW]);
  const m = METRICS[density];
  const full = density === "full";

  return (
    <div ref={wrap} className="sv-room">
      {tooBig ? (
        <p className="sv-muted">A room this large is shown as numbers only: {view.totalHeadcount} of {capacity} seats are taken.</p>
      ) : (
        <svg viewBox={`0 0 ${layout.width} ${layout.height}`} className="sv-svg" role="img" aria-label={`The room: ${view.totalHeadcount} of ${capacity} seats taken`} preserveAspectRatio="xMidYMid meet">
          {layout.groups.map((g) =>
            g.kind === "table" ? (
              <g key={`t${g.index}`}>
                <circle cx={g.cx} cy={g.cy} r={g.r} fill="var(--table-fill, var(--velvet))" stroke="var(--table-stroke, var(--brass-dim))" strokeWidth={2} />
                <text x={g.cx} y={g.cy + 4} textAnchor="middle" fontSize={full ? 13 : 10} fill="var(--ivory)" style={{ fontFamily: "var(--font-body)", fontWeight: 600 }}>{g.label.replace("Table ", "T")}</text>
              </g>
            ) : null,
          )}
          {layout.chairs.map((c) => {
            const o = owners.get(c.index);
            const g = o ? byId.get(o.guestId) : undefined;
            if (!o || !g) {
              return (
                <g key={`c${c.index}`} transform={`translate(${c.x} ${c.y})`}>
                  {held.has(c.index) ? (
                    <g>
                      <rect x={-m.cardW / 2 + 2} y={-m.cardH / 2 + 4} width={m.cardW - 4} height={m.cardH - 8} rx={9} fill="rgba(201,162,75,0.10)" stroke="var(--brass-bright)" strokeWidth={2} strokeDasharray="5 4" />
                      <Crown x={-8} y={-8} width={16} height={16} color="var(--brass-bright)" strokeWidth={2} />
                    </g>
                  ) : <EmptyChair angle={c.angle} />}
                </g>
              );
            }
            const plus = o.slot > 0;
            return (
              <g key={`c${c.index}-${g.id}`} transform={`translate(${c.x} ${c.y})`} className="sv-seat">
                <title>{plus ? `Guest of ${g.name}` : `${g.name}${g.vip ? ", VIP" : ""}`}</title>
                <rect x={-m.cardW / 2} y={-m.cardH / 2} width={m.cardW} height={m.cardH} rx={full ? 10 : 12} fill="var(--card)" stroke={plus ? "var(--brass)" : "var(--attending)"} strokeWidth={plus ? 1.6 : 2.4} strokeDasharray={plus ? "4 3" : undefined} />
                {plus ? (
                  <text y={full ? 5 : 4} textAnchor="middle" fontSize={full ? 15 : 12} fill="var(--card-muted)" style={{ fontFamily: "var(--font-body)", fontWeight: 600 }}>+1</text>
                ) : full ? (
                  <>
                    <text y={-4} textAnchor="middle" fontSize={12} fill="var(--card-text)" style={{ fontFamily: "var(--font-body)", fontWeight: 600 }}>{shortName(g.name)}</text>
                    {g.vip ? <Crown x={-m.cardW / 2 + 5} y={-m.cardH / 2 + 4} width={11} height={11} color="var(--velvet)" strokeWidth={2.2} /> : null}
                    {g.dietary.slice(0, 3).map((d, i, a) => <DietGlyph key={d} label={d} x={-(a.length * 14) / 2 + i * 14 + 1} y={10} size={12} color="var(--velvet)" />)}
                  </>
                ) : (
                  <text y={4} textAnchor="middle" fontSize={13} fill="var(--card-text)" style={{ fontFamily: "var(--font-body)", fontWeight: 700 }}>{initials(g.name)}</text>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}
