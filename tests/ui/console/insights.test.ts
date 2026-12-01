import { describe, expect, it } from "vitest";
import { dietaryMix, funnelOf, moneySaved, replyHistogram, reminderDraw, rupees } from "@/components/console/insights";
import type { RunView } from "@/lib/types";
import { msg, row, run } from "./helpers";

const view = (rows: ReturnType<typeof row>[], dietary: { label: string; count: number }[] = []) => ({ outcome: { rows, dietary } }) as unknown as Pick<RunView, "outcome">;

describe("funnel", () => {
  it("counts invited, answered, yes, seated across events", () => {
    const f = funnelOf([
      view([row({ guestId: "1" }), row({ guestId: "2", status: "DECLINED", phase: "DECLINED", seats: 0 }), row({ guestId: "3", status: "NO_REPLY", phase: "AWAITING", seats: 0 })]),
      view([row({ guestId: "4", status: "WAITLISTED", seats: 0 }), row({ guestId: "5", status: "DECLINED", phase: "OPTED_OUT", seats: 0 })]),
    ]);
    expect(f).toEqual({ invited: 5, answered: 4, coming: 2, seated: 1, declined: 2, silent: 1, waitlisted: 1 });
  });
  it("is all zeros with no data", () => expect(funnelOf([]).invited).toBe(0));
});

describe("reply histogram", () => {
  const rep = (frac: number) => msg({ id: String(frac), direction: "IN", kind: "REPLY", status: "received", at: run.startedAt + frac * 45 * 60_000 });
  it("buckets by fraction of the window and ignores late replies", () => {
    const h = replyHistogram([{ run, messages: [rep(0), rep(0.05), rep(0.5), rep(0.99), rep(1.2)] }], 10);
    expect(h).toEqual([2, 0, 0, 0, 0, 1, 0, 0, 0, 1]);
  });
});

describe("which email drew replies", () => {
  it("credits each reply to the latest email the guest had received", () => {
    const m = [
      msg({ id: "a", at: 1, kind: "INITIAL" }), msg({ id: "b", at: 2, kind: "REMINDER", seq: 1 }), msg({ id: "c", at: 3, direction: "IN", kind: "REPLY", status: "received" }),
      msg({ id: "d", guestId: "G2", at: 1, kind: "INITIAL" }), msg({ id: "e", guestId: "G2", at: 2, direction: "IN", kind: "REPLY", status: "received" }),
      msg({ id: "f", guestId: "G2", at: 3, kind: "CLARIFY", seq: 1 }), msg({ id: "g", guestId: "G2", at: 4, direction: "IN", kind: "REPLY", status: "received" }),
    ];
    expect(reminderDraw([{ messages: m }])).toEqual({ afterInitial: 1, afterReminder1: 1, afterReminder2: 0, afterClarify: 1 });
  });
});

describe("dietary mix and money", () => {
  it("adds up and sorts", () => {
    expect(dietaryMix([view([], [{ label: "vegan", count: 2 }, { label: "jain", count: 1 }]), view([], [{ label: "vegan", count: 1 }])])).toEqual([{ label: "vegan", count: 3 }, { label: "jain", count: 1 }]);
  });
  it("shows the working from the brief's own figures and never invents savings", () => {
    expect(moneySaved(0)).toEqual({ events: 0, expectedWrong: 0, low: 0, high: 0 });
    const m = moneySaved(3);
    expect(m.expectedWrong).toBe(1);
    expect(m.low).toBe(40_000);
    expect(m.high).toBe(60_000);
    expect(moneySaved(15).high).toBe(300_000);
    expect(rupees(300000)).toBe("₹3,00,000");
  });
});

import { apportion, hourIst, replyHours } from "@/components/console/insights";
describe("insight forms", () => {
  it("apportion always fills exactly the cells and keeps the order of size", () => {
    for (const counts of [[5, 3, 2], [1, 1, 1], [33, 33, 34], [0, 7, 0], [97, 2, 1]]) {
      const parts = apportion(counts, 100);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(100);
    }
    expect(apportion([0, 0, 0], 100)).toEqual([0, 0, 0]);
    expect(apportion([1, 1, 1], 100).sort()).toEqual([33, 33, 34]);
    expect(apportion([50, 25], 4)).toEqual([3, 1]);
  });
  it("hours are Indian time and replies are counted by hour", () => {
    expect(hourIst(Date.UTC(2026, 0, 1, 0, 0))).toBe(5); // 05:30 IST
    expect(hourIst(Date.UTC(2026, 0, 1, 18, 29))).toBe(23);
    const at = Date.UTC(2026, 0, 1, 4, 0); // 09:30 IST
    const mk = (over: object) => ({ id: "x", direction: "IN", kind: "REPLY", status: "received", at, ...over }) as never;
    const h = replyHours([mk({}), mk({}), mk({ direction: "OUT" }), mk({ status: "ignored" })]);
    expect(h[9]).toBe(2);
    expect(h.reduce((a, b) => a + b, 0)).toBe(2);
  });
});
