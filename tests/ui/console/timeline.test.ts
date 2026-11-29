import { describe, expect, it } from "vitest";
import { buildLanes, makeScale, markersFor, nowFraction, realSecondsLeft } from "@/components/console/timeline";
import { msg, row, run } from "./helpers";

describe("timeline scaling", () => {
  it("maps the window onto the drawing and clamps outside it", () => {
    const s = makeScale(0, 100, 10, 110);
    expect(s.x(0)).toBe(10);
    expect(s.x(50)).toBe(60);
    expect(s.x(100)).toBe(110);
    expect(s.x(-5)).toBe(10);
    expect(s.x(500)).toBe(110);
  });
  it("places the first email, two reminders and the close", () => {
    expect(markersFor(run).map((m) => m.key)).toEqual(["first", "r1", "r2", "close"]);
  });
  it("drops reminder slots that cannot fire before the close", () => {
    expect(markersFor({ ...run, reminderGapMs: 30 * 60_000 }).map((m) => m.key)).toEqual(["first", "r1", "close"]);
    expect(markersFor({ ...run, reminderGapMs: 60 * 60_000 }).map((m) => m.key)).toEqual(["first", "close"]);
  });
  it("knows where now is, and how long is left in real time under the demo clock", () => {
    expect(nowFraction(run, run.startedAt + 22.5 * 60_000)).toBeCloseTo(0.5);
    expect(nowFraction(run, run.startedAt - 1)).toBe(0);
    expect(nowFraction(run, run.closesAt + 99)).toBe(1);
    expect(realSecondsLeft({ closesAt: run.closesAt, clockSpeed: 60 }, run.closesAt - 30 * 60_000)).toBe(30);
  });
});

describe("lanes", () => {
  it("builds one lane per guest with sent and received dots, converting real time to run time", () => {
    const fast = { ...run, clockSpeed: 60 };
    const lanes = buildLanes(fast, [row({ guestId: "G001" }), row({ guestId: "G002" })], [
      msg({ id: "1", at: fast.startedAt }),
      msg({ id: "2", direction: "IN", kind: "REPLY", status: "received", at: fast.startedAt + 2000, from: "a@example.com" }),
      msg({ id: "3", guestId: null, kind: "FINAL_HEADCOUNT" }),
      msg({ id: "4", guestId: "G002", status: "queued" }),
    ]);
    expect(lanes).toHaveLength(2);
    expect(lanes[0]!.events.map((e) => [e.dir, e.at - fast.startedAt])).toEqual([["OUT", 0], ["IN", 120_000]]);
    expect(lanes[1]!.events).toHaveLength(0);
  });
  it("flags replies after the close as late", () => {
    const lanes = buildLanes(run, [row({ guestId: "G001" })], [msg({ id: "1", direction: "IN", kind: "REPLY", status: "received", at: run.closesAt + 5 })]);
    expect(lanes[0]!.events[0]!.late).toBe(true);
  });
});
