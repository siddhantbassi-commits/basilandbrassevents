import { describe, expect, it } from "vitest";
import { parseFinalEmail } from "@/lib/api/final-email";

describe("parseFinalEmail", () => {
  it("parses the exact contract example", () => {
    const body = ["G001 | ATTENDING | 2", "G002 | DECLINED | 0", "G003 | WAITLISTED | 0", "G004 | NO_REPLY | 0", "", "Total headcount: 57", "", "Dietary requirements:", "vegan: 3", "vegetarian: 12"].join("\n");
    expect(parseFinalEmail(body)).toEqual({
      lines: [
        { guestId: "G001", status: "ATTENDING", seats: 2 },
        { guestId: "G002", status: "DECLINED", seats: 0 },
        { guestId: "G003", status: "WAITLISTED", seats: 0 },
        { guestId: "G004", status: "NO_REPLY", seats: 0 },
      ],
      totalHeadcount: 57,
      dietary: { vegan: 3, vegetarian: 12 },
    });
  });

  it("'none' means an empty dietary map", () => {
    const r = parseFinalEmail("G001 | ATTENDING | 1\n\nTotal headcount: 1\n\nDietary requirements:\nnone\n");
    expect(r.dietary).toEqual({});
    expect(r.totalHeadcount).toBe(1);
  });

  it("tolerates CRLF, extra spaces, trailing blanks and multi-word labels", () => {
    const body = "G001|ATTENDING|3\r\n G002  |  DECLINED  |  0 \r\n\r\nTotal headcount:   3\r\n\r\nDietary requirements:\r\nnut allergy: 2\r\ngluten-free: 1\r\n\r\n";
    const r = parseFinalEmail(body);
    expect(r.lines).toHaveLength(2);
    expect(r.lines[1]).toEqual({ guestId: "G002", status: "DECLINED", seats: 0 });
    expect(r.totalHeadcount).toBe(3);
    expect(r.dietary).toEqual({ "nut allergy": 2, "gluten-free": 1 });
  });

  it("ignores prose, and a guest-like line after the dietary header is not a guest line", () => {
    const r = parseFinalEmail("Hello host,\nG001 | ATTENDING | 1\nTotal headcount: 1\nDietary requirements:\nvegan: 1\nG009 | ATTENDING | 9");
    expect(r.lines.map((l) => l.guestId)).toEqual(["G001"]);
  });

  it("returns nulls and empties for garbage instead of throwing", () => {
    expect(parseFinalEmail("")).toEqual({ lines: [], totalHeadcount: null, dietary: {} });
    expect(parseFinalEmail("nonsense | MAYBE | x")).toEqual({ lines: [], totalHeadcount: null, dietary: {} });
  });
});
