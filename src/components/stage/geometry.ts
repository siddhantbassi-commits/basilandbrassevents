/**
 * Chair layout math for the Stage. Pure: no React, no DOM. One chair per unit of venue capacity.
 * Group 0 (table 1, or row A) is the one NEAREST THE STAGE, which is the bottom of the drawing.
 */
export type RoomMode = "tables" | "rows";
export type Density = "full" | "compact";
export const TABLE_SIZE = 8;
export const COMPACT_ABOVE = 96; // more chairs than this switch to small badge-only seats

export interface Metrics {
  /** Occupied-seat footprint. */
  cardW: number;
  cardH: number;
  /** Distance from table centre to chair centre. */
  ring: number;
  tableR: number;
  cellW: number;
  cellH: number;
  seatW: number;
  rowH: number;
  aisle: number;
  padX: number;
  padTop: number;
  padBottom: number;
}

export const METRICS: Record<Density, Metrics> = {
  full: { cardW: 96, cardH: 56, ring: 132, tableR: 54, cellW: 348, cellH: 312, seatW: 106, rowH: 72, aisle: 40, padX: 24, padTop: 20, padBottom: 12 },
  compact: { cardW: 44, cardH: 44, ring: 70, tableR: 28, cellW: 190, cellH: 182, seatW: 56, rowH: 58, aisle: 26, padX: 20, padTop: 16, padBottom: 10 },
};

export function pickDensity(chairCount: number): Density {
  return chairCount > COMPACT_ABOVE ? "compact" : "full";
}

export interface Chair {
  /** Index 0..n-1, stable for a given seat: the same chair keeps its number when the view changes. */
  index: number;
  x: number;
  y: number;
  group: number;
  slot: number;
  /** "Table 2, seat 5" or "Row C, seat 4". */
  label: string;
  /** Angle in degrees from the table centre (tables only): used to turn an empty chair to face its table. */
  angle?: number;
}

export type GroupShape =
  | { kind: "table"; index: number; cx: number; cy: number; r: number; label: string; seats: number }
  | { kind: "row"; index: number; y: number; x: number; label: string };

export interface RoomLayout {
  mode: RoomMode;
  density: Density;
  width: number;
  height: number;
  chairs: Chair[];
  groups: GroupShape[];
  /** Tables per row, or seats per row. */
  columns: number;
}

export function rowLabel(i: number): string {
  let s = "";
  let n = i;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** Accept being drawn this much smaller than natural size before choosing fewer columns. */
const MIN_FIT = 0.8;

/** The drawing is never scaled up past this, so cards on a huge monitor are larger but never cartoonish. */
export const MAX_SCALE = 1.3;

export function layoutRoom(chairCount: number, mode: RoomMode, density: Density, availWidth = 1100, availHeight?: number): RoomLayout {
  const n = Math.max(0, Math.floor(chairCount));
  const m = METRICS[density];
  const avail = Number.isFinite(availWidth) && availWidth > 0 ? availWidth : 1100;
  const availH = availHeight !== undefined && Number.isFinite(availHeight) && availHeight > 0 ? availHeight : undefined;
  return mode === "tables" ? layoutTables(n, m, density, avail, availH) : layoutRows(n, m, density, avail);
}

function layoutTables(n: number, m: Metrics, density: Density, avail: number, availH?: number): RoomLayout {
  const tableCount = Math.ceil(n / TABLE_SIZE);
  const maxCols = clamp(Math.floor((avail - 2 * m.padX) / MIN_FIT / m.cellW), 1, 10);
  let cols = Math.max(1, Math.min(maxCols, tableCount || 1));
  if (availH && cols > 1) {
    // Given the height of the viewing box, take the fewest columns whose whole room still fits without scrolling: bigger cards, same view.
    for (let c = 1; c < cols; c++) {
      const w = 2 * m.padX + c * m.cellW;
      const h = m.padTop + m.padBottom + Math.ceil(tableCount / c) * m.cellH;
      if (availH / h >= Math.min(avail / w, MAX_SCALE)) { cols = c; break; }
    }
  }
  const gridRows = Math.max(1, Math.ceil(tableCount / cols));
  const width = 2 * m.padX + cols * m.cellW;
  const height = m.padTop + m.padBottom + gridRows * m.cellH;
  const chairs: Chair[] = [];
  const groups: GroupShape[] = [];
  for (let t = 0; t < tableCount; t++) {
    const gridRow = Math.floor(t / cols); // 0 = nearest the stage = bottom
    const inRow = gridRow === gridRows - 1 ? tableCount - cols * (gridRows - 1) : cols;
    const colInRow = t - gridRow * cols;
    const rowOffset = ((cols - inRow) * m.cellW) / 2; // a short top row is centred
    const cx = m.padX + rowOffset + colInRow * m.cellW + m.cellW / 2;
    const cy = m.padTop + (gridRows - 1 - gridRow) * m.cellH + m.cellH / 2;
    const seats = Math.min(TABLE_SIZE, n - t * TABLE_SIZE);
    groups.push({ kind: "table", index: t, cx, cy, r: m.tableR, label: `Table ${t + 1}`, seats });
    const start = -90 + 180 / seats; // a short table spreads its chairs evenly
    for (let s = 0; s < seats; s++) {
      const angle = start + (360 / seats) * s;
      const rad = (angle * Math.PI) / 180;
      chairs.push({ index: t * TABLE_SIZE + s, x: round(cx + m.ring * Math.cos(rad)), y: round(cy + m.ring * Math.sin(rad)), group: t, slot: s, label: `Table ${t + 1}, seat ${s + 1}`, angle });
    }
  }
  return { mode: "tables", density, width, height, chairs, groups, columns: cols };
}

function layoutRows(n: number, m: Metrics, density: Density, avail: number): RoomLayout {
  const labelW = density === "full" ? 34 : 26;
  const maxPer = clamp(Math.floor((avail - 2 * m.padX - labelW - m.aisle) / MIN_FIT / m.seatW), 4, density === "full" ? 18 : 40);
  const rowCount = Math.max(1, Math.ceil(n / maxPer));
  const perRow = Math.max(1, Math.ceil(n / rowCount));
  const hasAisle = perRow >= 8;
  const rowWidth = perRow * m.seatW + (hasAisle ? m.aisle : 0);
  const width = 2 * m.padX + labelW + rowWidth;
  const height = m.padTop + m.padBottom + rowCount * m.rowH;
  const chairs: Chair[] = [];
  const groups: GroupShape[] = [];
  for (let r = 0; r < rowCount; r++) {
    const seatsHere = Math.min(perRow, n - r * perRow);
    if (seatsHere <= 0) break;
    const y = m.padTop + (rowCount - 1 - r) * m.rowH + m.rowH / 2;
    const used = seatsHere * m.seatW + (hasAisle && seatsHere >= 8 ? m.aisle : 0);
    const x0 = m.padX + labelW + (rowWidth - used) / 2;
    groups.push({ kind: "row", index: r, y, x: m.padX + labelW / 2, label: rowLabel(r) });
    for (let s = 0; s < seatsHere; s++) {
      const aisleShift = hasAisle && seatsHere >= 8 && s >= Math.ceil(seatsHere / 2) ? m.aisle : 0;
      chairs.push({ index: r * perRow + s, x: round(x0 + s * m.seatW + m.seatW / 2 + aisleShift), y, group: r, slot: s, label: `Row ${rowLabel(r)}, seat ${s + 1}` });
    }
  }
  return { mode: "rows", density, width, height, chairs, groups, columns: perRow };
}

const round = (v: number) => Math.round(v * 10) / 10;

/** True when two axis-aligned boxes (centre + size) overlap by more than `slack` px: used by tests to prove cards never collide. */
export function boxesOverlap(a: { x: number; y: number }, b: { x: number; y: number }, w: number, h: number, slack = 0): boolean {
  return Math.abs(a.x - b.x) < w - slack && Math.abs(a.y - b.y) < h - slack;
}
