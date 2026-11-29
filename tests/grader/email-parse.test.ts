import { describe, expect, it } from "vitest";
import { parseFinalBody } from "../../scripts/lib/email-parse";

const GOOD = "G001 | ATTENDING | 2\nG002 | DECLINED | 0\nG003 | WAITLISTED | 0\nG004 | NO_REPLY | 0\n\nTotal headcount: 2\n\nDietary requirements:\nvegan: 1\nvegetarian: 1\n";

describe("grader email parser (independent of the app)", () => {
  it("accepts the exact format with no issues", () => {
    const p = parseFinalBody(GOOD);
    expect(p.formatIssues).toEqual([]);
    expect(p.lines).toHaveLength(4);
    expect(p.total).toBe(2);
    expect(p.dietary).toEqual({ vegan: 1, vegetarian: 1 });
    expect(p.dietaryLabelsInOrder).toEqual(["vegan", "vegetarian"]);
  });

  it("'none' is accepted when there are no requirements", () => {
    const p = parseFinalBody("G001 | ATTENDING | 1\n\nTotal headcount: 1\n\nDietary requirements:\nnone");
    expect(p.formatIssues).toEqual([]);
    expect(p.dietary).toEqual({});
  });

  it("complains about each deviation", () => {
    expect(parseFinalBody("G001 | ATTENDING | 1\nTotal headcount: 1\n\nDietary requirements:\nnone").formatIssues.join(" ")).toMatch(/blank line after the guest lines/);
    expect(parseFinalBody("G001 | ATTENDING | 1\n\nTotal: 1\n\nDietary requirements:\nnone").formatIssues.join(" ")).toMatch(/Total headcount/);
    expect(parseFinalBody("G001 | ATTENDING | 1\n\nTotal headcount: 1\n\nDietary needs:\nnone").formatIssues.join(" ")).toMatch(/Dietary requirements:/);
    expect(parseFinalBody("G001 | ATTENDING | 1\n\nTotal headcount: 1\n\nDietary requirements:\n").formatIssues.join(" ")).toMatch(/none/);
    expect(parseFinalBody("G001 | Attending | 1\n\nTotal headcount: 1\n\nDietary requirements:\nnone").formatIssues.join(" ")).toMatch(/guest lines/);
    expect(parseFinalBody("G001 | ATTENDING | 1\n\nTotal headcount: 1\n\nDietary requirements:\nvegan - 1").formatIssues.join(" ")).toMatch(/unexpected line/);
  });

  it("handles CRLF and trailing newlines, never throws on junk", () => {
    expect(parseFinalBody(GOOD.replace(/\n/g, "\r\n")).formatIssues).toEqual([]);
    expect(() => parseFinalBody("")).not.toThrow();
    expect(parseFinalBody("").lines).toEqual([]);
  });
});
