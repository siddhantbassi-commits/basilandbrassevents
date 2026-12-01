/**
 * The rule of seats as a score. The result is NOT drawn by hand: every run calls the browser-safe `allocate` from
 * "@/lib/engine/client", the same function the engine uses, and the scene is built from what it returns.
 */
import { allocate, comparePriority, type Party } from "@/lib/engine/client";
import { actor, type Scene } from "@/components/motion/timeline";
import type { Chapter } from "@/components/motion/useTimelinePlayer";

export interface DemoParty { id: string; name: string; vip: boolean; seats: number; decidedAt: number; idx: number }

export const PARTIES: readonly DemoParty[] = [
  { id: "a", name: "Asha +1", vip: false, seats: 2, decidedAt: 10, idx: 0 },
  { id: "d", name: "Dev", vip: false, seats: 1, decidedAt: 12, idx: 1 },
  { id: "m", name: "Meera +2", vip: false, seats: 3, decidedAt: 15, idx: 2 },
  { id: "i", name: "Isha", vip: false, seats: 1, decidedAt: 20, idx: 3 },
  { id: "n", name: "Nikhil +3", vip: false, seats: 4, decidedAt: 25, idx: 4 },
  { id: "t", name: "Tara", vip: false, seats: 1, decidedAt: 30, idx: 5 },
  { id: "k", name: "Kapoor family", vip: true, seats: 4, decidedAt: 40, idx: 6 },
  { id: "s", name: "Mr Sethi", vip: true, seats: 2, decidedAt: 50, idx: 7 },
];
export const MINI_PARTIES: readonly DemoParty[] = [PARTIES[0]!, PARTIES[1]!, PARTIES[2]!, PARTIES[3]!, PARTIES[6]!];

export interface Pt { x: number; y: number }
export interface SeatLayout {
  W: number; H: number; kind: "wide" | "tall";
  card: { w: number; h: number };
  slot: (i: number) => Pt;
  wing: (k: number) => Pt;
  chair: (k: number) => Pt;
  roomFrame: { x: number; y: number; w: number; h: number };
  wingFrame: { x: number; y: number; w: number; h: number };
  queueLabel: Pt; roomLabel: Pt; wingLabel: Pt;
}

export function seatLayout(kind: "wide" | "tall", n: number, capacity: number): SeatLayout {
  const card = kind === "wide" ? { w: 196, h: 36 } : { w: 172, h: 34 };
  if (kind === "wide") {
    const cols = 5, sp = 46, rows = Math.max(1, Math.ceil(capacity / cols));
    const ox = 300, oy = 70;
    const H = Math.max(60 + n * 44 + 16, oy + rows * sp + 40);
    return {
      W: 900, H, kind, card,
      slot: (i) => ({ x: 16 + card.w / 2, y: 52 + i * 44 }),
      wing: (k) => ({ x: 640 + card.w / 2 - 10, y: 66 + k * 44 }),
      chair: (k) => ({ x: ox + 23 + (k % cols) * sp, y: oy + 18 + Math.floor(k / cols) * sp }),
      roomFrame: { x: ox - 14, y: oy - 22, w: cols * sp + 28, h: rows * sp + 32 },
      wingFrame: { x: 620, y: 20, w: 266, h: Math.max(60 + n * 44 - 10, 120) },
      queueLabel: { x: 16, y: 22 }, roomLabel: { x: ox - 6, y: 28 }, wingLabel: { x: 632, y: 40 },
    };
  }
  const cols = 4, sp = 44, rows = Math.max(1, Math.ceil(capacity / cols));
  const ox = 222, oy = 52;
  const roomH = rows * sp + 30;
  const wy = oy + roomH + 34;
  return {
    W: 400, H: Math.max(40 + n * 42 + 10, wy + 20 + Math.min(n, 5) * 40 + 20), kind, card,
    slot: (i) => ({ x: 8 + card.w / 2, y: 44 + i * 42 }),
    wing: (k) => ({ x: 400 - 6 - card.w / 2 + 0, y: wy + 22 + k * 40 }),
    chair: (k) => ({ x: ox + 17 + (k % cols) * sp, y: oy + 18 + Math.floor(k / cols) * sp }),
    roomFrame: { x: ox - 8, y: oy - 18, w: cols * sp + 14, h: roomH },
    wingFrame: { x: 0, y: wy - 8, w: 400, h: 20 + Math.min(n, 5) * 40 + 18 },
    queueLabel: { x: 8, y: 20 }, roomLabel: { x: ox, y: 20 }, wingLabel: { x: 8, y: wy + 8 },
  };
}

export interface SeatPlan {
  /** parties in reply order */
  replyOrder: DemoParty[];
  /** parties in walk order (VIPs first, then reply order) */
  walk: DemoParty[];
  seated: Set<string>;
  used: number;
  /** chair index of each seated party's seats, in order */
  chairsOf: Map<string, number[]>;
  /** wing slot of each waitlisted party */
  wingOf: Map<string, number>;
}

/** Runs the REAL seating rule for `capacity` and turns its answer into a drawing plan. */
export function planSeats(parties: readonly DemoParty[], capacity: number): SeatPlan {
  const asParties: Party[] = parties.map((p) => ({ guestId: p.id, vip: p.vip, seats: p.seats, decidedAt: p.decidedAt, idx: p.idx }));
  const res = allocate(capacity, asParties);
  const seated = new Set(res.seated.map((s) => s.guestId));
  const byId = new Map(parties.map((p) => [p.id, p]));
  const walk = [...asParties].sort(comparePriority).map((p) => byId.get(p.guestId)!);
  const replyOrder = [...parties].sort((a, b) => a.decidedAt - b.decidedAt || a.idx - b.idx);
  const chairsOf = new Map<string, number[]>();
  const wingOf = new Map<string, number>();
  let k = 0, w = 0;
  for (const p of walk) {
    if (seated.has(p.id)) { chairsOf.set(p.id, Array.from({ length: p.seats }, () => k++)); } else wingOf.set(p.id, w++);
  }
  return { replyOrder, walk, seated, used: res.used, chairsOf, wingOf };
}

export function seatChapters(scale: number): Chapter[] {
  const T = (ms: number) => Math.round(ms * scale);
  return [
    { id: "replies", at: 0, end: T(2000), title: "Replies, in the order they came", text: "Each party is a guest and everyone they bring. Parties join the queue as their final answer arrives." },
    { id: "vip", at: T(2000), end: T(3400), title: "VIPs step to the front", text: "VIPs are seated first, whatever time they replied. Everyone else keeps their reply order." },
    { id: "walk", at: T(3400), end: T(9800), title: "Down the list: a party sits only if it fits whole", text: "A party is never split. If it does not fit, it waits in the wings and the list moves on, so a smaller party behind it may still get in." },
    { id: "done", at: T(9800), end: T(11200), title: "Never over capacity", text: "The seats taken can never pass the seats in the room. The wings hold the rest, in order." },
  ];
}

export function buildSeatScene(plan: SeatPlan, L: SeatLayout, scale: number): { scene: Scene; duration: number } {
  const T = (ms: number) => Math.round(ms * scale);
  const sc: Scene = {};
  const n = plan.replyOrder.length;
  const replyIdx = new Map(plan.replyOrder.map((p, i) => [p.id, i]));
  const walkIdx = new Map(plan.walk.map((p, i) => [p.id, i]));
  const step = Math.max(520, 820);
  const walkStart = T(3600);
  plan.replyOrder.forEach((p) => {
    const r = replyIdx.get(p.id)!, w = walkIdx.get(p.id)!;
    const a = L.slot(r), b = L.slot(w);
    const tIn = T(200 + r * 140), tIn1 = tIn + T(520);
    const tw = walkStart + w * T(step);
    const keysX: [number, number, ("out" | "inOut")?][] = [[0, a.x - 40], [tIn, a.x - 40], [tIn1, a.x, "out"], [T(2000), a.x], [T(2900), b.x, "inOut"]];
    const keysY: [number, number, ("out" | "inOut")?][] = [[0, a.y], [T(2000), a.y], [T(2900), b.y, "inOut"]];
    if (!plan.seated.has(p.id)) {
      const wp = L.wing(plan.wingOf.get(p.id)!);
      keysX.push([tw + T(120), b.x], [tw + T(900), wp.x, "inOut"]);
      keysY.push([tw + T(120), b.y], [tw + T(900), wp.y, "inOut"]);
    }
    sc[`p_${p.id}`] = actor({ x: keysX, y: keysY, o: [[0, 0], [tIn, 0], [tIn1, 1, "linear"]] });
    sc[`ok_${p.id}`] = { o: [[tw, 0], [tw + T(300), plan.seated.has(p.id) ? 1 : 0, "linear"]] };
    sc[`no_${p.id}`] = { o: [[tw, 0], [tw + T(300), plan.seated.has(p.id) ? 0 : 1, "linear"]] };
    const chairs = plan.chairsOf.get(p.id) ?? [];
    chairs.forEach((ck, i) => {
      const c = L.chair(ck);
      const t0 = tw + T(150) + i * T(110);
      sc[`tok_${p.id}_${i}`] = actor({
        x: [[0, c.x], ],
        y: [[0, c.y]],
        s: [[t0, 0.2], [t0 + T(520), 1, "back"]],
        o: [[t0, 0], [t0 + T(120), 1, "linear"]],
      });
      // the token travels from the party's card to its chair, then settles
      const from = L.slot(w);
      sc[`tok_${p.id}_${i}`] = actor(sc[`tok_${p.id}_${i}`]!, { x: [[t0, from.x + L.card.w / 2 - 14], [t0 + T(560), c.x, "inOut"]], y: [[t0, from.y], [t0 + T(560), c.y, "inOut"]] });
    });
  });
  const duration = walkStart + n * T(step) + T(900);
  sc.result = { o: [[duration - T(800), 0], [duration, 1, "linear"]] };
  // x/y duplicate keys at the same time are harmless; make sure each track is sorted
  for (const id of Object.keys(sc)) for (const k of Object.keys(sc[id]!) as (keyof typeof sc[string])[]) sc[id]![k] = [...sc[id]![k]!].sort((a, b) => a[0] - b[0]);
  return { scene: sc, duration };
}
