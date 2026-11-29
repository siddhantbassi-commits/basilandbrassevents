import type { GuestStatus } from "@/lib/types";

export interface FinalLine {
  guestId: string;
  status: GuestStatus;
  seats: number;
}

export interface ParsedFinalEmail {
  lines: FinalLine[];
  /** null when the "Total headcount:" line is missing. */
  totalHeadcount: number | null;
  dietary: Record<string, number>;
}

const LINE_RE = /^\s*([^|\s][^|]*?)\s*\|\s*(ATTENDING|DECLINED|WAITLISTED|NO_REPLY)\s*\|\s*(\d+)\s*$/;
const TOTAL_RE = /^\s*Total headcount:\s*(\d+)\s*$/i;
const DIETARY_HEADER_RE = /^\s*Dietary requirements:\s*$/i;
const DIETARY_LINE_RE = /^\s*(.+?)\s*:\s*(\d+)\s*$/;

/** Parse the plain-text Final headcount email (format in docs/CONTRACTS.md) back into numbers. */
export function parseFinalEmail(body: string): ParsedFinalEmail {
  const lines: FinalLine[] = [];
  const dietary: Record<string, number> = {};
  let totalHeadcount: number | null = null;
  let inDietary = false;
  for (const raw of body.split(/\r?\n/)) {
    if (inDietary) {
      const t = raw.trim();
      if (t === "" || /^none$/i.test(t)) continue;
      const m = DIETARY_LINE_RE.exec(raw);
      if (m?.[1] && m[2]) dietary[m[1]] = (dietary[m[1]] ?? 0) + Number(m[2]);
      continue;
    }
    if (DIETARY_HEADER_RE.test(raw)) {
      inDietary = true;
      continue;
    }
    const total = TOTAL_RE.exec(raw);
    if (total?.[1]) {
      totalHeadcount = Number(total[1]);
      continue;
    }
    const line = LINE_RE.exec(raw);
    if (line?.[1] && line[2] && line[3]) lines.push({ guestId: line[1], status: line[2] as GuestStatus, seats: Number(line[3]) });
  }
  return { lines, totalHeadcount, dietary };
}
