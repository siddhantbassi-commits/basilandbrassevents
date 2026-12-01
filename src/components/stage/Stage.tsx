"use client";
/**
 * THE STAGE: the room drawn behind a proscenium, one chair per unit of venue capacity, a guest card on every occupied
 * chair, waitlisted parties standing in the wings, everyone else in a tray, and a real table one toggle away.
 * It is a pure view of a RunView: give it a newer view and it animates the difference.
 */
import "./stage.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { DoorOpen, LayoutGrid, Maximize2, Minus, Plus, Rows3, Sparkles, Table2, Users } from "lucide-react";
import type { RunView } from "@/lib/types";
import WhyThisNumber from "@/components/console/WhyThisNumber";
import RoomSvg, { type ChairItem } from "./RoomSvg";
import { layoutRoom, pickDensity, type RoomMode } from "./geometry";
import { assignSeats, heldChairs, ownersOf, packedPositions, type Placement } from "./seats";
import { diffViews } from "./diff";
import { STATUS, describeRow, initials, shortName } from "./labels";
import { Legend, Proscenium, Sparks } from "./parts";
import { Tray, Wings } from "./Sides";
import GuestPopover from "./GuestPopover";
import StageTable from "./StageTable";
import { useVirtualNow } from "./useVirtualNow";

const MAX_CHAIRS = 800;
const ZOOMS = [0.6, 0.8, 1, 1.25, 1.6, 2];
const FINALE_MS = 4800;

interface Flyer {
  id: string;
  name: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
}

export default function Stage({ view, onChanged }: { view: RunView; onChanged?: () => void }) {
  const reduced = useReducedMotion() ?? false;
  const runId = view.run.runId;
  const rows = view.outcome.rows;
  const capacity = view.outcome.capacity;
  const open = view.run.phase === "OPEN" || view.run.phase === "CLOSING";
  const closed = view.run.phase === "CLOSED";
  const now = useVirtualNow(view);

  const [mode, setMode] = useState<RoomMode>("tables");
  const [showAll, setShowAll] = useState(true);
  const [asTable, setAsTable] = useState(false);
  const [zoomIdx, setZoomIdx] = useState(2);
  const [find, setFind] = useState("");
  const [why, setWhy] = useState<string | null>(null);
  const [availW, setAvailW] = useState(1100);
  const [availH, setAvailH] = useState(0);
  const [ready, setReady] = useState(false);
  const [finale, setFinale] = useState(0); // 0 = not playing, otherwise a key that restarts the effect
  const [flyers, setFlyers] = useState<Flyer[]>([]);
  const [announce, setAnnounce] = useState("");

  const frameRef = useRef<HTMLDivElement>(null);
  const roomRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const wingEls = useRef(new Map<string, HTMLElement>());
  const wingRects = useRef(new Map<string, { x: number; y: number }>());
  const placementRef = useRef<Placement | null>(null);
  const prevView = useRef<RunView | null>(null);
  const handledDiff = useRef<unknown>(null);
  const finaleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // ---- who sits where (stable across views)
  const parties = useMemo(
    () =>
      rows
        .map((r, i) => ({ r, idx: i + 1 }))
        .filter(({ r }) => r.status === "ATTENDING" && r.seats > 0)
        .map(({ r, idx }) => ({ guestId: r.guestId, seats: r.seats, vip: r.vip, decidedAt: r.decidedAt, idx })),
    [rows],
  );
  const placement = useMemo(() => assignSeats(placementRef.current, parties, capacity), [parties, capacity]);
  useEffect(() => {
    placementRef.current = placement;
  }, [placement]);

  // ---- what changed since the last view
  const diff = useMemo(() => diffViews(prevView.current, view), [view]);
  useEffect(() => {
    prevView.current = view;
  }, [view]);

  const owners = useMemo(() => ownersOf(placement), [placement]);
  const byId = useMemo(() => new Map(rows.map((r) => [r.guestId, r])), [rows]);
  // event-night check-in: who is through the door (only a closed run has arrivals)
  const arrivedMap = closed ? view.arrived : undefined;
  const arrivedTotal = closed ? view.counts.arrivedPeople ?? Object.values(view.arrived ?? {}).reduce((a, b) => a + b, 0) : 0;
  const silentIds = view.outcome.silentVips;
  const held = useMemo(() => (open ? heldChairs(owners, Math.min(capacity, MAX_CHAIRS), silentIds.length) : []), [open, owners, capacity, silentIds.length]);

  const tooBig = capacity > MAX_CHAIRS;
  const everySeat = showAll && !tooBig;
  const occupiedCount = owners.size;
  const chairCount = everySeat ? capacity : Math.max(1, occupiedCount);
  const density = pickDensity(chairCount);
  const layout = useMemo(() => layoutRoom(chairCount, mode, density, availW, availH || undefined), [chairCount, mode, density, availW, availH]);
  const packed = useMemo(() => packedPositions(owners), [owners]);

  const items = useMemo(() => {
    const out: ChairItem[] = [];
    const per = new Array<number>(layout.groups.length).fill(0);
    const place = (chairIdx: number, pos: number) => {
      const chair = layout.chairs[pos];
      if (!chair) return;
      const o = owners.get(chairIdx);
      const row = o ? byId.get(o.guestId) : undefined;
      if (o && row) {
        per[chair.group] = (per[chair.group] ?? 0) + 1;
        const fresh = diff.promoted.includes(row.guestId) ? "promoted" : diff.joined.includes(row.guestId) ? "join" : null;
        const here = o.slot < (arrivedMap?.[row.guestId] ?? 0);
        out.push({ chair, key: chairIdx, kind: o.slot === 0 ? "guest" : "plus", row, slot: o.slot, partySize: placement.get(row.guestId)?.length ?? 1, fresh, here });
      } else if (everySeat) out.push({ chair, key: chairIdx, kind: held.includes(chairIdx) ? "held" : "empty" });
    };
    if (everySeat) for (let i = 0; i < Math.min(capacity, layout.chairs.length); i++) place(i, i);
    else for (const [chairIdx, pos] of packed) place(chairIdx, pos);
    return { list: out, per };
  }, [layout, owners, byId, diff, held, everySeat, capacity, packed, placement, arrivedMap]);

  const waitlist = useMemo(() => rows.filter((r) => r.status === "WAITLISTED").sort((a, b) => (a.waitlistPosition ?? 999) - (b.waitlistPosition ?? 999)), [rows]);
  const away = useMemo(() => rows.filter((r) => r.status === "DECLINED" || r.status === "NO_REPLY"), [rows]);
  const attendingParties = rows.filter((r) => r.status === "ATTENDING").length;
  const headcount = view.outcome.totalHeadcount;
  const plusOnes = Math.max(0, headcount - attendingParties);
  const summary = `${view.run.eventName}: ${headcount} of ${capacity} seats taken, ${attendingParties} guests and ${plusOnes} plus-ones, across ${layout.groups.length} ${mode === "tables" ? "tables" : "rows"}. ${waitlist.length} waiting in the wings, ${away.filter((r) => r.status === "DECLINED").length} declined, ${away.filter((r) => r.status === "NO_REPLY").length} not replied${held.length ? `, ${held.length} seat${held.length === 1 ? "" : "s"} held for a silent VIP` : ""}.${closed ? ` On the night: ${arrivedTotal} of ${headcount} people have arrived.` : ""} Use the Table view button for a full list of every guest.`;

  // ---- measure the room, so tables wrap to the width available
  useEffect(() => {
    const el = roomRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      setAvailW(Math.max(280, Math.round(el.clientWidth / 40) * 40));
      setAvailH(Math.round(Math.min(window.innerHeight * 0.78, 1300) / 40) * 40 - 40); // the room's own max-height, less its padding
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    const t = setTimeout(() => setReady(true), 600);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
      clearTimeout(t);
    };
  }, [asTable]);

  // ---- popover state: hover, focus, or pinned by click/tap/Enter
  const [hoverKey, setHoverKey] = useState<number | null>(null);
  const [focusKey, setFocusKey] = useState<number | null>(null);
  const [pinKey, setPinKey] = useState<number | null>(null);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const activeKey = pinKey ?? hoverKey ?? focusKey;
  const keyboardOpen = useRef(false);

  const cancelLeave = () => leaveTimer.current && clearTimeout(leaveTimer.current);
  const scheduleLeave = () => {
    cancelLeave();
    leaveTimer.current = setTimeout(() => setHoverKey(null), 180);
  };

  useEffect(() => {
    if (pinKey == null) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest(".stg-seat") || t.closest(".stg-pop")) return;
      setPinKey(null);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [pinKey]);

  useEffect(() => {
    if (pinKey != null && keyboardOpen.current) {
      keyboardOpen.current = false;
      popRef.current?.querySelector<HTMLElement>("[data-why]")?.focus();
    }
  }, [pinKey]);

  const closePop = useCallback(
    (restoreFocus: boolean) => {
      const k = pinKey ?? activeKey;
      setPinKey(null);
      setHoverKey(null);
      if (restoreFocus && k != null) roomRef.current?.querySelector<HTMLElement>(`[data-seat="${k}"]`)?.focus();
    },
    [pinKey, activeKey],
  );

  const openWhy = (guestId: string) => {
    setPinKey(null);
    setHoverKey(null);
    setFocusKey(null);
    setWhy(guestId);
  };

  // ---- find a guest: highlight and scroll to their chair
  const onFind = (guestId: string) => {
    setFind(guestId);
    if (!guestId) return;
    const row = byId.get(guestId);
    if (!row) return;
    const chair = placement.get(guestId)?.[0];
    if (chair == null || asTable) {
      setAnnounce(`${row.name} is ${STATUS[row.status].word.toLowerCase()}${row.waitlistPosition ? `, number ${row.waitlistPosition} in the queue` : ""}. Opening the reasoning.`);
      setWhy(guestId);
      return;
    }
    setAnnounce(`${row.name}: ${describeRow(row)}.`);
    setPinKey(chair);
    requestAnimationFrame(() => roomRef.current?.querySelector<HTMLElement>(`[data-seat="${chair}"]`)?.scrollIntoView({ block: "center", inline: "center", behavior: reduced ? "auto" : "smooth" }));
  };

  // ---- finale: the curtain call
  const startFinale = useCallback(() => {
    if (reduced) return;
    clearTimeout(finaleTimer.current);
    setFinale((k) => k + 1);
    finaleTimer.current = setTimeout(() => setFinale(0), FINALE_MS);
  }, [reduced]);
  useEffect(() => () => clearTimeout(finaleTimer.current), []);
  useEffect(() => {
    if (diff.closed) startFinale();
  }, [diff, startFinale]);

  // ---- promotions arc in from the wings (positions captured at the previous commit)
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (frame && handledDiff.current !== diff) {
      handledDiff.current = diff;
      if (!reduced && diff.promoted.length > 0 && !asTable) {
        const fr = frame.getBoundingClientRect();
        const next: Flyer[] = [];
        for (const id of diff.promoted) {
          const from = wingRects.current.get(id);
          const seat = frame.querySelector<HTMLElement>(`[data-seat-guest="${CSS.escape(id)}"][data-slot="0"]`);
          if (from && seat) {
            const r = seat.getBoundingClientRect();
            next.push({ id, name: byId.get(id)?.name ?? "Guest", from, to: { x: r.left - fr.left + r.width / 2 - 56, y: r.top - fr.top + r.height / 2 - 18 } });
          }
        }
        if (next.length) setFlyers((f) => [...f, ...next]);
      }
      if (diff.joined.length + diff.promoted.length + diff.left.length > 0) {
        const names = (ids: string[]) => ids.map((i) => byId.get(i)?.name ?? i).join(", ");
        const bits: string[] = [];
        if (diff.joined.length) bits.push(`${names(diff.joined)} joined`);
        if (diff.promoted.length) bits.push(`${names(diff.promoted)} moved from the waitlist to a seat`);
        if (diff.left.length) bits.push(`${names(diff.left)} released a seat`);
        setAnnounce(bits.join(". ") + ".");
      }
    }
    if (frame) {
      const fr = frame.getBoundingClientRect();
      const m = new Map<string, { x: number; y: number }>();
      wingEls.current.forEach((el, id) => {
        const r = el.getBoundingClientRect();
        m.set(id, { x: r.left - fr.left, y: r.top - fr.top });
      });
      wingRects.current = m;
    }
  });

  const registerWing = useCallback((id: string, el: HTMLElement | null) => {
    if (el) wingEls.current.set(id, el);
    else wingEls.current.delete(id);
  }, []);

  // ---- geometry for the interactive layer
  const zoom = ZOOMS[zoomIdx];
  const W = layout.width;
  const H = layout.height;
  const interactive = items.list.filter((i) => i.kind !== "empty");
  const active = activeKey != null ? items.list.find((i) => i.key === activeKey) : undefined;
  const heldNames = held.map((_, i) => byId.get(silentIds[i]) ?? null);
  const activeHeldFor = active?.kind === "held" ? heldNames[held.indexOf(active.key)] ?? null : null;
  const popStyle: React.CSSProperties | undefined = active
    ? {
        left: `clamp(150px, ${(active.chair.x / W) * 100}%, calc(100% - 150px))`,
        top: `${(active.chair.y / H) * 100}%`,
        transform: active.chair.y / H > 0.38 ? "translate(-50%, calc(-100% - 34px))" : "translate(-50%, 34px)",
      }
    : undefined;

  const dimmed = closed || finale > 0;

  return (
    <section className="stg" aria-label={`The stage: ${view.run.eventName}`} data-testid="stage" data-phase={view.run.phase}>
      <div className="stg-bar">
        <div className="stg-toggles" role="group" aria-label="Room options">
          <div className="stg-seg" role="group" aria-label="Room layout">
            <button type="button" aria-pressed={mode === "tables"} onClick={() => setMode("tables")}><LayoutGrid size={15} aria-hidden="true" /> Banquet tables</button>
            <button type="button" aria-pressed={mode === "rows"} onClick={() => setMode("rows")}><Rows3 size={15} aria-hidden="true" /> Theatre rows</button>
          </div>
          <div className="stg-seg" role="group" aria-label="Which seats to draw">
            <button type="button" aria-pressed={everySeat} disabled={tooBig} onClick={() => setShowAll(true)}><Users size={15} aria-hidden="true" /> Show every seat</button>
            <button type="button" aria-pressed={!everySeat} onClick={() => setShowAll(false)}>Only seated</button>
          </div>
          <button type="button" className="stg-btn" aria-pressed={asTable} onClick={() => setAsTable((v) => !v)}>
            <Table2 size={15} aria-hidden="true" /> Table view
          </button>
          {!asTable && (
            <div className="stg-seg" role="group" aria-label="Zoom">
              <button type="button" onClick={() => setZoomIdx((z) => Math.max(0, z - 1))} disabled={zoomIdx === 0} aria-label="Zoom out"><Minus size={15} aria-hidden="true" /></button>
              <button type="button" onClick={() => setZoomIdx(2)} aria-label={`Fit to width (zoom ${Math.round(zoom * 100)} percent)`}><Maximize2 size={14} aria-hidden="true" /> Fit</button>
              <button type="button" onClick={() => setZoomIdx((z) => Math.min(ZOOMS.length - 1, z + 1))} disabled={zoomIdx === ZOOMS.length - 1} aria-label="Zoom in"><Plus size={15} aria-hidden="true" /></button>
            </div>
          )}
          {closed && !reduced && (
            <button type="button" className="stg-btn" onClick={startFinale}><Sparkles size={15} aria-hidden="true" /> Replay the curtain call</button>
          )}
        </div>
        <label className="stg-find">
          <span className="sr-only">Find a guest on the stage</span>
          <select value={find} onChange={(e) => onFind(e.target.value)} aria-label="Find a guest">
            <option value="">Find a guest…</option>
            {rows.map((r) => (
              <option key={r.guestId} value={r.guestId}>{r.name} ({STATUS[r.status].word.toLowerCase()})</option>
            ))}
          </select>
        </label>
      </div>

      <p id="stage-summary" className="sr-only">{summary}</p>
      <p className="sr-only" role="status" aria-live="polite">{announce}</p>

      <div className="stg-frame" ref={frameRef} data-dim={dimmed ? "on" : "off"} data-finale={finale > 0 ? "on" : "off"}>
        <Proscenium view={view} now={now} reduced={reduced} landing={finale > 0} />
        {closed && (
          <div className="stg-night" role="status" data-testid="stage-night">
            <span className="stg-night-label"><DoorOpen size={15} aria-hidden="true" /> On the night</span>
            <span className="stg-night-count" data-testid="stage-night-count">{arrivedTotal} of {headcount} people here</span>
            <span className="stg-night-bar" aria-hidden="true"><span style={{ width: `${headcount > 0 ? Math.min(100, Math.round((arrivedTotal / headcount) * 100)) : 0}%` }} /></span>
            <a className="stg-night-link" href="#check-in">Open check-in</a>
          </div>
        )}
        <div className="stg-house">
          <div className="stg-center">
            {asTable ? (
              <StageTable rows={rows} caption={summary} />
            ) : (
              <>
                <div className="stg-room" ref={roomRef} onKeyDown={(e) => e.key === "Escape" && activeKey != null && (e.stopPropagation(), closePop(true))}>
                  {chairCount > 0 && items.list.length > 0 ? (
                    <div className="stg-canvas" style={{ width: `${zoom * 100}%`, maxWidth: `${Math.round(W * 1.3 * zoom)}px`, aspectRatio: `${W} / ${H}` }}>
                      <RoomSvg layout={layout} items={items.list} occupiedPerGroup={items.per} highlightKey={activeKey ?? (find ? placement.get(find)?.[0] ?? null : null)} reduced={reduced || !ready} label={summary} describedBy="stage-summary" first={false} />
                      <div className="stg-layer">
                        {interactive.map((it) => {
                          const full = layout.density === "full";
                          const w = full ? (it.kind === "held" ? 68 : 96) : 44;
                          const h = full ? (it.kind === "held" ? 44 : 56) : 44;
                          const label =
                            it.kind === "held"
                              ? `${it.chair.label}: held for a silent VIP`
                              : `${it.chair.label}: ${it.kind === "plus" ? `plus-one, guest of ${it.row?.name}` : it.row ? describeRow(it.row) : ""}${it.here ? ", arrived" : ""}`;
                          return (
                            <button
                              key={it.key}
                              type="button"
                              className="stg-seat"
                              data-seat={it.key}
                              data-seat-guest={it.row?.guestId}
                              data-slot={it.slot ?? 0}
                              aria-label={label}
                              aria-haspopup="dialog"
                              aria-expanded={activeKey === it.key}
                              style={{ left: `${((it.chair.x - w / 2) / W) * 100}%`, top: `${((it.chair.y - h / 2) / H) * 100}%`, width: `${(w / W) * 100}%`, height: `${(h / H) * 100}%` }}
                              onPointerEnter={(e) => {
                                if (e.pointerType === "mouse") {
                                  cancelLeave();
                                  setHoverKey(it.key);
                                }
                              }}
                              onPointerLeave={(e) => e.pointerType === "mouse" && scheduleLeave()}
                              onFocus={() => setFocusKey(it.key)}
                              onBlur={(e) => {
                                if (!popRef.current?.contains(e.relatedTarget as Node | null)) setFocusKey(null);
                              }}
                              onClick={(e) => {
                                keyboardOpen.current = e.detail === 0;
                                setPinKey((p) => (p === it.key ? null : it.key));
                              }}
                            />
                          );
                        })}
                        {active && popStyle && (
                          <GuestPopover
                            ref={popRef}
                            row={active.row ?? null}
                            heldFor={activeHeldFor}
                            slot={active.slot ?? 0}
                            partySize={active.partySize ?? 1}
                            here={closed && active.row?.status === "ATTENDING" && active.row.seats > 0 ? { arrived: Math.min(active.row.seats, arrivedMap?.[active.row.guestId] ?? 0), seats: active.row.seats } : null}
                            chairLabel={active.chair.label}
                            style={popStyle}
                            onWhy={openWhy}
                            onClose={() => closePop(true)}
                            pinned={pinKey === active.key}
                            onEnter={cancelLeave}
                            onLeave={scheduleLeave}
                          />
                        )}
                      </div>
                    </div>
                  ) : (
                    <p className="stg-empty stg-emptyroom">No one is seated yet. Chairs fill as replies are read.</p>
                  )}
                </div>
                {tooBig && <p className="stg-note">This venue has {capacity} seats, more than can be drawn legibly, so only seated guests are shown. The table view lists everyone.</p>}
                <div className="stg-platform">
                  <span className="stg-footlights" aria-hidden="true" />
                  <span className="stg-platform-text">
                    {closed ? `The curtain call: ${headcount} people` : `${headcount} seated · ${view.outcome.seatsFree} free`}
                  </span>
                </div>
              </>
            )}
          </div>
          <Wings rows={waitlist} onWhy={openWhy} register={registerWing} />
        </div>

        {/* the curtain call: house lights dim, one spotlight sweeps the room */}
        {finale > 0 && <div key={`d${finale}`} className="stg-dim" aria-hidden="true" />}
        {finale > 0 && <div key={`s${finale}`} className="stg-sweep" aria-hidden="true" />}
        {flyers.map((f) => (
          <motion.div
            key={f.id + f.from.x + f.from.y}
            className="stg-flyer"
            aria-hidden="true"
            initial={{ x: f.from.x, y: f.from.y, opacity: 1, scale: 1 }}
            animate={{ x: [f.from.x, (f.from.x + f.to.x) / 2, f.to.x], y: [f.from.y, Math.min(f.from.y, f.to.y) - 90, f.to.y], opacity: [1, 1, 1, 0.0], scale: [1, 1.15, 1] }}
            transition={{ duration: 1.05, times: [0, 0.5, 1], ease: "easeInOut" }}
            onAnimationComplete={() => setFlyers((all) => all.filter((x) => x !== f))}
          >
            <span className="stg-flyer-badge">{initials(f.name)}</span>
            <span>{shortName(f.name, 10)}</span>
          </motion.div>
        ))}
      </div>

      <Tray rows={away} onWhy={openWhy} />
      <Legend showArrived={closed} />

      {why && byId.has(why) && <WhyThisNumber view={view} runId={runId} guestId={why} onClose={() => setWhy(null)} onChanged={onChanged} />}
    </section>
  );
}
