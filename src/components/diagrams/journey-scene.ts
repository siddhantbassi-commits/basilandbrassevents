/**
 * The score for "The journey of an invitation": where every actor stands and when it moves (milliseconds).
 * Two stagings of the same story: a wide stage for desktop, a tall one for phones. Pure data, so it is unit-tested.
 */
import { actor, fade, type Chapter0, type Scene } from "./journey-types";

export const GUESTS = ["Asha", "Rohan", "Meera", "Dev", "Isha"] as const;
/** Reply order (who answers first), which is the order the cards are made. Indexes into GUESTS. */
export const REPLY_ORDER = [0, 1, 3, 2, 4] as const;
/** Seating order: VIP first, then reply order, parties whole. Dev declined and takes no seat. */
export const SEAT_ORDER = [1, 0, 2, 4] as const;
export const SEATS: Record<number, number> = { 0: 2, 1: 1, 2: 1, 4: 1 };
export const HEADCOUNT = 5;
export const CHAIRS = 6;

export type Kind = "wide" | "tall";
export interface Pt { x: number; y: number }
export interface Layout {
  kind: Kind; W: number; H: number;
  sheet: Pt & { s: number };
  guests: Pt[];
  label: (i: number) => { x: number; y: number; anchor: "start" | "middle" };
  bubble: (i: number, w: number) => Pt;
  reader: Pt; cards: Pt[]; room: Pt; roomR: number; chairR: number;
  ticket: { from: Pt; to: Pt }; host: Pt;
  scale: number;
}

export function layoutFor(kind: Kind): Layout {
  if (kind === "wide") {
    const guests = [70, 145, 220, 295, 370].map((y) => ({ x: 300, y }));
    return {
      kind, W: 1000, H: 450, scale: 1,
      sheet: { x: 100, y: 220, s: 1 }, guests,
      label: (i) => ({ x: guests[i]!.x + 26, y: guests[i]!.y + 4, anchor: "start" }),
      bubble: (i, w) => ({ x: guests[i]!.x + 76 + w / 2, y: guests[i]!.y - 2 }),
      reader: { x: 600, y: 220 },
      cards: guests.map((g) => ({ x: 745, y: g.y })),
      room: { x: 905, y: 172 }, roomR: 26, chairR: 50,
      ticket: { from: { x: 905, y: 312 }, to: { x: 905, y: 398 } }, host: { x: 905, y: 398 },
    };
  }
  const guests = [52, 126, 200, 274, 348].map((x) => ({ x, y: 168 }));
  return {
    kind, W: 400, H: 770, scale: 1,
    sheet: { x: 200, y: 58, s: 0.56 }, guests,
    label: (i) => ({ x: guests[i]!.x, y: guests[i]!.y + 36, anchor: "middle" }),
    bubble: (i, w) => ({ x: Math.max(w / 2 + 8, Math.min(400 - w / 2 - 8, guests[i]!.x)), y: 238 + (i % 3) * 32 }),
    reader: { x: 200, y: 356 },
    cards: [0, 1, 2, 3, 4].map((i) => ({ x: 112, y: 420 + i * 58 })),
    room: { x: 300, y: 540 }, roomR: 22, chairR: 44,
    ticket: { from: { x: 300, y: 650 }, to: { x: 300, y: 724 } }, host: { x: 300, y: 724 },
  };
}

export const bubbleWidth = (text: string): number => Math.round(text.length * 6.3 + 28);
export const BUBBLES = [
  { id: "bA", guest: 0, text: "will bring my wife" },
  { id: "bR", guest: 1, text: "yes please, vegan" },
  { id: "bM1", guest: 2, text: "maybe, let me check" },
  { id: "bD", guest: 3, text: "sorry, can't make it" },
  { id: "bM2", guest: 2, text: "yes, I'll come" },
  { id: "bI", guest: 4, text: "haan, aa raha hoon" },
] as const;

/** Where chair k stands around the table (angles start at the top and go clockwise). */
export function chairPos(L: Layout, k: number): Pt & { angle: number } {
  const a = (-90 + (360 / CHAIRS) * k) * (Math.PI / 180);
  return { x: L.room.x + Math.cos(a) * L.chairR, y: L.room.y + Math.sin(a) * L.chairR, angle: (-90 + (360 / CHAIRS) * k) + 90 };
}

/** Which chairs belong to which guest, following SEAT_ORDER: [guestIndex, chairIndex][] */
export function chairAssignment(): [number, number][] {
  const out: [number, number][] = [];
  let k = 0;
  for (const g of SEAT_ORDER) for (let n = 0; n < SEATS[g]!; n++) out.push([g, k++]);
  return out;
}

export const CHAPTERS: readonly Chapter0[] = [
  { id: "roster", at: 0, end: 2000, title: "The roster arrives", text: "Your Excel file lands: one row for every guest on the list." },
  { id: "invite", at: 2000, end: 4500, title: "Every guest gets one invitation", text: "One email each, with its own reply address, so every answer finds its guest." },
  { id: "reply", at: 4500, end: 8300, title: "Replies come back in plain English", text: "“Will bring my wife.” “Maybe, let me check.” Even Hinglish. A maybe gets one question; the silent get a reminder, two at most." },
  { id: "read", at: 8300, end: 11300, title: "Each reply is read, then made tidy", text: "Gemini reads the words and code checks them. Out comes a card: seats, dietary needs. A decline is simply a decline." },
  { id: "seat", at: 11300, end: 13600, title: "The rule of seats fills the room", text: "VIPs first, then first to reply. A party is never split, and the room is never over capacity." },
  { id: "final", at: 13600, end: 16200, title: "One number, to the host", text: "The final headcount is stamped on a single ticket and sent once. The caterer is never contacted." },
];

export const DURATION = 16200;

export function buildScene(L: Layout): Scene {
  const sc: Scene = {};
  const s = L.sheet;
  const rowOff = (i: number) => (-48 + i * 30) * s.s;
  sc.sheet = actor({ x: [[0, L.kind === "wide" ? -110 : 200], [1100, s.x, "out"]], y: [[0, L.kind === "wide" ? s.y : -60], [1100, s.y, "out"]], o: fade(0, 520), s: [[0, s.s]] });
  GUESTS.forEach((_, i) => { sc[`row${i}`] = actor({ o: [[1200 + i * 150, 0], [1360 + i * 150, 1, "linear"], [1760 + i * 150, 0, "linear"]] }); });

  // invitations
  GUESTS.forEach((_, i) => {
    const g = L.guests[i]!;
    const t0 = 2100 + i * 170, land = t0 + 950;
    const sx = s.x, sy = s.y + rowOff(i);
    const ex = L.kind === "wide" ? g.x - 40 : g.x;
    const ey = L.kind === "wide" ? g.y - 4 : g.y - 40;
    sc[`env${i}`] = actor({
      x: [[t0, sx], [land, ex, "inOut"]],
      y: [[t0, sy], [t0 + 470, Math.min(sy, ey) - 44, "out"], [land, ey, "in"]],
      r: [[t0, -12], [land, 0]],
      s: [[t0, 0.5], [t0 + 260, 1, "back"]],
      o: [[t0, 0], [t0 + 120, 1, "linear"], [land, 1, "linear"], [land + 260, 0, "linear"]],
    });
    sc[`g${i}`] = actor({ x: [[0, g.x]], y: [[0, g.y]], o: [[0, 0.32], [land, 0.32], [land + 260, 1, "linear"]], s: [[land, 1], [land + 160, 1.16, "out"], [land + 460, 1, "inOut"]] });
  });

  // replies
  const popAt: Record<string, number> = { bA: 4650, bR: 5050, bM1: 5850, bD: 5450, bM2: 7350, bI: 7750 };
  const travelOrder = ["bA", "bR", "bD", "bM2", "bI"];
  BUBBLES.forEach((b) => {
    const w = bubbleWidth(b.text);
    const p = L.bubble(b.guest, w);
    const tp = popAt[b.id]!;
    const k = travelOrder.indexOf(b.id);
    const tracks = [{ x: [[0, p.x]], y: [[0, p.y]], s: [[tp, 0.2], [tp + 380, 1, "back"]], o: [[tp, 0], [tp + 130, 1, "linear"]] } as Record<string, readonly (readonly [number, number, ("linear" | "out" | "in" | "inOut" | "back" | "hold")?])[]>];
    if (b.id === "bM1") tracks.push({ o: [[6450, 1], [6750, 0, "linear"]] });
    if (k >= 0) {
      const tb = 8400 + k * 320, ta = tb + 800;
      tracks.push({ x: [[tb, p.x], [ta, L.reader.x - 4, "inOut"]], y: [[tb, p.y], [ta, L.reader.y, "inOut"]], s: [[tb, 1], [ta, 0.3, "inOut"]], o: [[tb, 1], [ta - 140, 1, "linear"], [ta, 0, "linear"]] });
    }
    sc[b.id] = actor(...tracks);
  });
  // one question for the maybe, one reminder for the silent
  const from = { x: s.x + 40, y: s.y };
  const qEnd = L.kind === "wide" ? { x: L.guests[2]!.x - 40, y: L.guests[2]!.y - 4 } : { x: L.guests[2]!.x, y: L.guests[2]!.y - 40 };
  const rEnd = L.kind === "wide" ? { x: L.guests[4]!.x - 40, y: L.guests[4]!.y - 4 } : { x: L.guests[4]!.x, y: L.guests[4]!.y - 40 };
  const fly = (t0: number, to: Pt, lift: number) => actor({
    x: [[t0, from.x], [t0 + 900, to.x, "inOut"]], y: [[t0, from.y], [t0 + 450, Math.min(from.y, to.y) - lift, "out"], [t0 + 900, to.y, "in"]],
    s: [[t0, 0.5], [t0 + 250, 1, "back"]], o: [[t0, 0], [t0 + 120, 1, "linear"], [t0 + 900, 1, "linear"], [t0 + 1150, 0, "linear"]], r: [[t0, -10], [t0 + 900, 0]],
  });
  sc.envQ = fly(6350, qEnd, 36);
  sc.envR = fly(6500, rEnd, 70);

  // reader and cards
  const arrive = (k: number) => 8400 + k * 320 + 800;
  sc.reader = actor({ x: [[0, L.reader.x]], y: [[0, L.reader.y]], s: [[0, 1], ...REPLY_ORDER.flatMap((_, k) => [[arrive(k) - 120, 1], [arrive(k) + 120, 1.12, "out"], [arrive(k) + 420, 1, "inOut"]] as [number, number, ("out" | "inOut")?][])], o: [[0, 0.55], [7000, 0.55], [8300, 1, "linear"]] });
  REPLY_ORDER.forEach((gi, k) => {
    const ta = arrive(k);
    const c = L.cards[gi]!;
    sc[`card${gi}`] = actor({
      x: [[ta + 60, L.reader.x], [ta + 720, c.x, "out"]],
      y: [[ta + 60, L.reader.y], [ta + 720, c.y, "out"]],
      s: [[ta + 60, 0.3], [ta + 720, 1, "back"]],
      o: [[ta + 60, 0], [ta + 200, 1, "linear"]],
    });
    const gp = L.guests[gi]!;
    sc[gi === 3 ? "no3" : `ok${gi}`] = actor({ x: [[0, gp.x + 20]], y: [[0, gp.y - 22]], o: [[ta + 500, 0], [ta + 760, 1, "linear"]], s: [[ta + 500, 0.3], [ta + 860, 1, "back"]] });
  });

  // seating
  const assign = chairAssignment();
  const seatTime: Record<number, number> = { 1: 11400, 0: 11780, 2: 12160, 4: 12540 };
  SEAT_ORDER.forEach((gi) => {
    const t0 = seatTime[gi]!;
    const chairs = assign.filter(([g]) => g === gi).map(([, k]) => chairPos(L, k));
    const c = L.cards[gi]!;
    const mid = chairs[0]!;
    const prev = sc[`card${gi}`]!;
    sc[`card${gi}`] = actor(prev, {
      x: [[t0, c.x], [t0 + 760, mid.x, "inOut"]], y: [[t0, c.y], [t0 + 760, mid.y, "inOut"]],
      s: [[t0, 1], [t0 + 760, 0.22, "inOut"]], o: [[t0 + 520, 1], [t0 + 760, 0, "linear"]],
    });
    chairs.forEach((ch, n) => {
      const id = `seat${gi}_${n}`;
      sc[id] = actor({ x: [[0, ch.x]], y: [[0, ch.y]], s: [[t0 + 600, 0], [t0 + 950, 1, "back"]], o: [[t0 + 600, 0], [t0 + 700, 1, "linear"]] });
    });
  });
  const dc = L.cards[3]!;
  sc.card3 = actor(sc.card3!, { y: [[11350, dc.y], [11800, dc.y + 14, "out"]], o: [[11350, 1], [11800, 0, "linear"]] });

  // the headcount ticket
  const { from: tf, to: tt } = L.ticket;
  sc.ticket = actor({ x: [[0, tf.x], [15000, tf.x], [15900, tt.x, "inOut"]], y: [[0, tf.y + 10], [13700, tf.y + 10], [14100, tf.y, "out"], [15000, tf.y], [15900, tt.y - 8, "inOut"]], s: [[13700, 0.86], [14100, 1, "back"], [15000, 1], [15900, 0.78, "inOut"]], r: [[15000, 0], [15900, -4, "inOut"]], o: [[13700, 0], [13900, 1, "linear"]] });
  sc.tv = { v: [[13950, 0], [14550, HEADCOUNT, "out"]] };
  sc.stamp = actor({ s: [[14650, 2.6], [14900, 1, "back"]], o: [[14650, 0], [14740, 1, "linear"]], r: [[14650, -4], [14900, -14, "out"]], x: [[0, 0]], y: [[0, 0]] });
  sc.host = actor({ x: [[0, L.host.x]], y: [[0, L.host.y]], s: [[0, 1], [15800, 1], [16000, 1.14, "out"], [16200, 1, "inOut"]], o: [[0, 0.7], [15500, 0.7], [15900, 1, "linear"]] });
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI * 2 * i) / 8, r = 34 + (i % 2) * 10;
    sc[`sp${i}`] = actor({ x: [[15880, tt.x], [16200, tt.x + Math.cos(a) * r, "out"]], y: [[15880, tt.y - 8], [16200, tt.y - 8 + Math.sin(a) * r, "out"]], o: [[15880, 0], [15920, 1, "linear"], [16200, 0, "linear"]], s: [[15880, 1], [16200, 0.4]] });
  }
  return sc;
}
