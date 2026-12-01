import { describe, expect, it } from "vitest";
import { displayName, opaqueGuestId, redactRunView } from "@/lib/share/redact";
import type { GuestRow, RunView } from "@/lib/types";
import { BASE_NOW, RUN_A, gRow, makeView } from "../attention/builders";

const SECRET_REASON = "Replied yes, 1 guest (PRIVATE-REASON-TEXT)";
const rows = (): GuestRow[] => [
  gRow("G001", { name: "Meera Iyer", email: "meera.iyer@acme-private.test", vip: true, status: "ATTENDING", phase: "COMING", seats: 2, requestedSeats: 2, reason: SECRET_REASON, decidedAt: BASE_NOW - 5000, dietary: [{ label: "vegetarian", count: 1 }, { label: "other", count: 1, note: "allergic to kiwi, call me on 9876543210" }] }),
  gRow("G002", { name: "Dev Malhotra", email: "dev@acme-private.test", status: "ATTENDING", phase: "COMING", seats: 1, requestedSeats: 1, reason: SECRET_REASON, decidedAt: BASE_NOW - 9000 }),
  gRow("G003", { name: "=HYPERLINK(\"http://evil\")", email: "g3@acme-private.test", status: "DECLINED", phase: "DECLINED", reason: "Asked not to be contacted" }),
  gRow("G004", { name: "Neha Rao", email: "neha@acme-private.test", status: "WAITLISTED", phase: "COMING", requestedSeats: 3, waitlistPosition: 1, reason: SECRET_REASON, plusOneUnknown: true }),
  gRow("G005", { name: "silent.vip@acme-private.test", email: "silent.vip@acme-private.test", vip: true, silentVip: true, status: "NO_REPLY", bounced: true, reason: "Their invitation bounced" }),
  gRow("G006", { name: "Anne-Marie O'Neil-Smith", email: "am@acme-private.test", status: "NO_REPLY" }),
];
const view = (): RunView => {
  const v = makeView({ rows: rows(), eventName: "Autumn Gala", closesInMs: 30 * 60_000 });
  v.run.hostEmail = "host.private@agency.test";
  v.warnings = [{ severity: "warning", code: "DUP", message: "Duplicate address dup@acme-private.test" }];
  v.counts = { guests: 6, emailsSent: 9, remindersSent: 2, clarificationsSent: 1, repliesReceived: 3, bounced: 1, unmatchedReplies: 4, arrivedPeople: 1 };
  v.arrived = { G001: 1 };
  v.final = {
    ...v.outcome, finalEmail: { subject: "[EV-01] Final headcount", body: "G001 | ATTENDING | 2\nTotal headcount: 3" },
    escalations: [{ guestId: "G005", subject: "[EV-01] ESCALATION [G005]", body: "VIP silent" }], guestNotices: [],
  };
  return v;
};

describe("redactRunView", () => {
  const out = redactRunView(view(), { secret: "k", generatedAt: 42 });
  const json = JSON.stringify(out);

  it("carries no email address, no '@', no host address", () => {
    expect(json).not.toContain("@");
    expect(json).not.toMatch(/[A-Za-z0-9._-]+\.test\b/);
    expect(json).not.toContain("acme-private");
    expect(json).not.toContain("host.private");
    expect(json).not.toContain("agency");
  });
  it("carries no reason, audit, message, warning, final-email or escalation text", () => {
    for (const s of ["PRIVATE-REASON", "Asked not to be contacted", "bounced", "Duplicate address", "Final headcount", "ESCALATION", "VIP silent", "kiwi", "9876543210", "Replied yes"]) {
      expect(json, s).not.toContain(s);
    }
    for (const k of ["reason", "email", "hostEmail", "warnings", "counts", "final", "escalations", "bounced", "arrived", "mailMode", "runId", "shortCode", "outcome", "audit", "messages", "unmatched", "plusOneUnknown", "silentVip", "decidedAt", "guestId"]) {
      expect(json, k).not.toMatch(new RegExp(`"${k}"`, "i"));
    }
  });
  it("carries no roster guest id and no run id", () => {
    for (const id of ["G001", "G002", "G003", "G004", "G005", "G006", RUN_A]) expect(json).not.toContain(id);
  });
  it("copies only the allow-listed top-level keys", () => {
    expect(Object.keys(out).sort()).toEqual(
      ["capacity", "closedAt", "closesAt", "clockSpeed", "eventId", "eventName", "generatedAt", "guests", "now", "phase", "projectedMax", "projectedMin", "secondsRemaining", "seatsFree", "startedAt", "totalHeadcount"].sort(),
    );
    for (const g of out.guests) expect(Object.keys(g).every((k) => ["id", "name", "status", "seats", "vip", "dietary", "waitlistPosition", "partySize"].includes(k))).toBe(true);
  });
  it("keeps what the client may see", () => {
    expect(out).toMatchObject({ eventName: "Autumn Gala", eventId: "EV-01", phase: "OPEN", capacity: 50, totalHeadcount: 3, generatedAt: 42, secondsRemaining: 1800 });
    const meera = out.guests.find((g) => g.name === "Meera I.")!;
    expect(meera).toMatchObject({ status: "ATTENDING", seats: 2, vip: true, dietary: ["vegetarian", "other"] });
    const neha = out.guests.find((g) => g.name === "Neha R.")!;
    expect(neha).toMatchObject({ status: "WAITLISTED", seats: 0, waitlistPosition: 1, partySize: 3 });
  });
  it("names are first name plus last initial, and never an address or a formula", () => {
    expect(out.guests.map((g) => g.name)).toContain("Anne-Marie O.");
    expect(out.guests.some((g) => g.name === "Guest")).toBe(true); // the address-as-name
    expect(out.guests.every((g) => !/^[=+\-@]/.test(g.name))).toBe(true);
    expect(displayName("Meera Iyer")).toBe("Meera I.");
    expect(displayName("Cher")).toBe("Cher");
    expect(displayName("  ")).toBe("Guest");
    expect(displayName("x@y.com")).toBe("Guest");
    expect(displayName("María José de la Cruz")).toBe("María C.");
    expect(displayName("=SUM(A1) Jones")).toMatch(/^SUMA1 J\.$/);
  });
  it("orders seated guests first (VIP, then answer order), then the waitlist, then the rest opaquely", () => {
    expect(out.guests.map((g) => g.status)).toEqual(["ATTENDING", "ATTENDING", "WAITLISTED", ...out.guests.slice(3).map((g) => g.status)]);
    expect(out.guests[0]!.name).toBe("Meera I."); // VIP before the earlier-answering non-VIP
    expect(out.guests[1]!.name).toBe("Dev M.");
    const rest = out.guests.slice(3).map((g) => g.id);
    expect(rest).toEqual([...rest].sort());
  });
  it("guest ids are opaque, stable, unique and secret-dependent", () => {
    const ids = out.guests.map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((i) => /^[0-9a-f]{10}$/.test(i))).toBe(true);
    expect(redactRunView(view(), { secret: "k" }).guests.map((g) => g.id)).toEqual(ids);
    expect(redactRunView(view(), { secret: "other" }).guests[0]!.id).not.toBe(ids[0]);
    expect(opaqueGuestId(RUN_A, "G001")).toBe(opaqueGuestId(RUN_A, "G001"));
    expect(opaqueGuestId(RUN_A, "G001")).not.toBe(opaqueGuestId(RUN_A, "G002"));
  });
  it("does not reveal roster order for people who have not answered", () => {
    const a = redactRunView(makeView({ rows: [gRow("G1", { name: "A One" }), gRow("G2", { name: "B Two" }), gRow("G3", { name: "C Three" })] }), { secret: "k" });
    const b = redactRunView(makeView({ rows: [gRow("G3", { name: "C Three" }), gRow("G2", { name: "B Two" }), gRow("G1", { name: "A One" })] }), { secret: "k" });
    expect(a.guests.map((g) => g.name)).toEqual(b.guests.map((g) => g.name));
  });
  it("does not mutate the view it is given", () => {
    const v = view();
    const before = JSON.stringify(v);
    redactRunView(v, { secret: "k" });
    expect(JSON.stringify(v)).toBe(before);
  });
  it("shows a closed run calmly: no countdown left, final headcount kept", () => {
    const v = makeView({ rows: rows(), phase: "CLOSED", closedAgoMs: 1000 });
    const o = redactRunView(v, { secret: "k" });
    expect(o.phase).toBe("CLOSED");
    expect(o.secondsRemaining).toBe(0);
    expect(o.totalHeadcount).toBe(3);
    expect(JSON.stringify(o)).not.toContain("@");
  });
  it("scrubs an address pasted into the event name", () => {
    const o = redactRunView(makeView({ rows: [], eventName: "Gala contact boss@agency.test today" }));
    expect(JSON.stringify(o)).not.toContain("@");
    expect(o.eventName).toBe("Gala contact today");
  });
  it("allow-lists dietary labels", () => {
    const o = redactRunView(makeView({ rows: [gRow("G1", { status: "ATTENDING", seats: 1, dietary: [{ label: "peanuts and kiwi (a@b.c)", count: 1 }, { label: "vegan", count: 1 }] })] }));
    expect(o.guests[0]!.dietary).toEqual(["other", "vegan"]);
    expect(JSON.stringify(o)).not.toContain("kiwi");
  });
  it("demo clock: secondsRemaining is real seconds", () => {
    const v = makeView({ rows: [], closesInMs: 3_600_000, clockSpeed: 60 });
    expect(redactRunView(v).secondsRemaining).toBe(60);
  });
  it("carries no event details (venue, address, dress code, notes), whatever they contain", () => {
    const v = view();
    v.run.details = { startMs: 1, venueName: "Secret Venue", venueAddress: "12 Hidden Lane", dressCode: "Black tie", notes: "call organiser@agency.test on 9876543210" };
    const text = JSON.stringify(redactRunView(v, { secret: "k" }));
    for (const s of ["Secret Venue", "Hidden Lane", "Black tie", "organiser", "9876543210", "details", "startMs"]) expect(text, s).not.toContain(s);
  });
});
