/** Independent parser for the Final headcount email (written from the brief, not shared with the app). */

export type Status = "ATTENDING" | "DECLINED" | "WAITLISTED" | "NO_REPLY";

export interface ParsedFinal {
  lines: { guestId: string; status: Status; seats: number }[];
  total: number | null;
  dietary: Record<string, number>;
  dietaryLabelsInOrder: string[];
  /** Human-readable problems with the layout (blank lines, headings, ordering...). Empty when the format is exact. */
  formatIssues: string[];
}

const LINE = /^(\S+) \| (ATTENDING|DECLINED|WAITLISTED|NO_REPLY) \| (\d+)$/;

export function parseFinalBody(body: string): ParsedFinal {
  const issues: string[] = [];
  const raw = body.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
  const lines: ParsedFinal["lines"] = [];
  let i = 0;
  while (i < raw.length) {
    const m = LINE.exec(raw[i] ?? "");
    if (!m) break;
    lines.push({ guestId: m[1] as string, status: m[2] as Status, seats: Number(m[3]) });
    i++;
  }
  if (lines.length === 0) issues.push("no guest lines in the form 'G001 | ATTENDING | 2' at the top of the email");
  if ((raw[i] ?? "x") !== "") issues.push("expected a blank line after the guest lines");
  else i++;
  let total: number | null = null;
  const t = /^Total headcount: (\d+)$/.exec(raw[i] ?? "");
  if (t) {
    total = Number(t[1]);
    i++;
  } else issues.push("expected 'Total headcount: N' after the guest lines");
  if ((raw[i] ?? "x") !== "") issues.push("expected a blank line after the total");
  else i++;
  const dietary: Record<string, number> = {};
  const order: string[] = [];
  if ((raw[i] ?? "") !== "Dietary requirements:") issues.push("expected the heading 'Dietary requirements:'");
  else {
    i++;
    for (; i < raw.length; i++) {
      const row = raw[i] ?? "";
      if (row === "none") continue;
      const d = /^(.+): (\d+)$/.exec(row);
      if (d) {
        dietary[d[1] as string] = Number(d[2]);
        order.push(d[1] as string);
      } else issues.push(`unexpected line in the dietary section: ${JSON.stringify(row)}`);
    }
    if (order.length === 0 && raw[raw.length - 1] !== "none") issues.push("with no dietary requirements the section must say 'none'");
  }
  return { lines, total, dietary, dietaryLabelsInOrder: order, formatIssues: issues };
}
