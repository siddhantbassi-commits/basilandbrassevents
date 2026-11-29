import { describe, expect, it } from "vitest";
import type { GuestRow, GuestStatus, RunView } from "@/lib/types";
import { diffViews } from "@/components/stage/diff";
import { formatCountdown, spokenCountdown, virtualNow, windowProgress } from "@/components/stage/time";
import { dietarySummary, initials, shortName } from "@/components/stage/labels";

function row(guestId: string, status: GuestStatus, seats = status === "ATTENDING" ? 1 : 0): GuestRow {
  return { guestId, name: guestId, email: `${guestId}@example.test`, vip: false, status, seats, requestedSeats: Math.max(1, seats), phase: "COMING", reason: "", silentVip: false, dietary: [], decidedAt: 1, plusOneUnknown: false, bounced: false };
}
function view(rows: GuestRow[], phase: "OPEN" | "CLOSED" = "OPEN"): RunView {
  return {
    run: { phase, closedAt: null, runId: "r", shortCode: "abc123", eventId: "EV-01", eventName: "Gala", capacity: 10, hostEmail: "h@example.test", reminderGapMs: 1, windowMs: 1, startedAt: 0, closesAt: 1, mailMode: "sandbox", clockSpeed: 1 },
    now: 0,
    outcome: { rows, capacity: 10, totalHeadcount: rows.reduce((a, r) => a + r.seats, 0), seatsFree: 0, dietary: [], waitlist: [], projectedMin: 0, projectedMax: 0, silentVips: [] },
    final: null, warnings: [], counts: { guests: rows.length, emailsSent: 0, remindersSent: 0, clarificationsSent: 0, repliesReceived: 0, bounced: 0, unmatchedReplies: 0 },
    nextDueAt: null, open: phase === "OPEN",
  };
}

describe("diffViews", () => {
  it("is empty for a first view and for an identical one", () => {
    const v = view([row("G1", "ATTENDING")]);
    expect(diffViews(null, v).joined).toEqual([]);
    expect(diffViews(v, view([row("G1", "ATTENDING")]))).toMatchObject({ joined: [], promoted: [], left: [], closed: false });
  });
  it("finds joiners, promotions, leavers and closing", () => {
    const prev = view([row("G1", "NO_REPLY"), row("G2", "WAITLISTED"), row("G3", "ATTENDING"), row("G4", "ATTENDING")]);
    const next = view([row("G1", "ATTENDING"), row("G2", "ATTENDING"), row("G3", "DECLINED"), row("G4", "ATTENDING")], "CLOSED");
    const d = diffViews(prev, next);
    expect(d.joined).toEqual(["G1"]);
    expect(d.promoted).toEqual(["G2"]);
    expect(d.left).toEqual(["G3"]);
    expect(d.closed).toBe(true);
    expect(d.headcountDelta).toBe(1);
  });
  it("does not call it closing again once closed", () => {
    expect(diffViews(view([], "CLOSED"), view([], "CLOSED")).closed).toBe(false);
  });
});

describe("countdown and virtual clock", () => {
  it("formats", () => {
    expect(formatCountdown(0)).toBe("0s");
    expect(formatCountdown(-5)).toBe("0s");
    expect(formatCountdown(45_999)).toBe("45s");
    expect(formatCountdown(12 * 60_000 + 4_000)).toBe("12m 04s");
    expect(formatCountdown(3 * 3600_000 + 5 * 60_000)).toBe("3h 05m");
    expect(formatCountdown(2 * 86400_000 + 3 * 3600_000)).toBe("2d 3h");
    expect(formatCountdown(NaN)).toBe("0s");
  });
  it("speaks it", () => {
    expect(spokenCountdown(12 * 60_000 + 1_000)).toBe("12 minutes 1 second");
    expect(spokenCountdown(0)).toBe("0 seconds");
  });
  it("advances virtual time by speed, never backwards", () => {
    expect(virtualNow(1000, 5000, 7000, 1)).toBe(3000);
    expect(virtualNow(1000, 5000, 7000, 60)).toBe(1000 + 2000 * 60);
    expect(virtualNow(1000, 5000, 4000, 60)).toBe(1000);
    expect(virtualNow(1000, 0, 1000, 0)).toBe(2000);
  });
  it("measures window progress", () => {
    expect(windowProgress(0, 100, 25)).toBe(0.25);
    expect(windowProgress(0, 100, 500)).toBe(1);
    expect(windowProgress(0, 0, 5)).toBe(1);
  });
});

describe("names and labels", () => {
  it("makes initials", () => {
    expect(initials("Neha Rao")).toBe("NR");
    expect(initials("Madonna")).toBe("MA");
    expect(initials("  ")).toBe("?");
    expect(initials("'=SUM(A1)")).toBe("SU");
    expect(initials("Ananya Venkata Subramanian")).toBe("AS");
  });
  it("shortens names to fit", () => {
    expect(shortName("Neha Rao")).toBe("Neha R.");
    expect(shortName("Venkatasubramanian Iyer").length).toBeLessThanOrEqual(11);
    expect(shortName("Christopher Hemsworth", 11)).toBe("Christopher");
    expect(shortName("")).toBe("Guest");
  });
  it("summarises dietary needs", () => {
    expect(dietarySummary({ dietary: [] })).toBe("none");
    expect(dietarySummary({ dietary: [{ label: "vegan", count: 2 }, { label: "other", count: 1, note: "no onion" }] })).toBe("vegan ×2, no onion");
  });
});
