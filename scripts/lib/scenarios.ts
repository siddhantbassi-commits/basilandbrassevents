/**
 * Valid-case scenarios. Every expected number below was worked out by hand from the brief (docs/CONTRACTS.md A1 to A15),
 * not computed by the code under test. Times are VIRTUAL minutes after the first emails (clock_speed makes them pass quickly).
 */
import { arr, obj, sleep, str } from "./http";
import { Ctx, Run, ViewInfo, checkFinal, checkInvariants, countKind, outKinds } from "./run";
import { SimpleRoster } from "./xlsx-builder";

export interface Scenario {
  id: string;
  title: string;
  run: (ctx: Ctx) => Promise<void>;
}

const roster = (tag: string, eventId: string, capacity: number, gap: number, window: number, guests: SimpleRoster["guests"]): SimpleRoster => ({
  tag,
  eventId,
  capacity,
  gapMinutes: gap,
  windowMinutes: window,
  guests,
});
const ids = (...list: string[]) => list.map((id) => ({ id }));

async function parallel(run: Run, replies: [string, string][]): Promise<void> {
  await Promise.all(replies.map(([g, t]) => run.replyOk(g, t)));
}

// Reply texts: plain, unambiguous English so both the AI reader and a rules fallback should agree.
const YES = "Yes, I'll be there!";
const YES_ALONE = "Yes, just me, I'll be there.";
const NO = "Sorry, I can't make it.";
const MAYBE = "Maybe, I'm not sure yet.";

export const SCENARIOS: Scenario[] = [
  {
    id: "V01",
    title: "plain attend, decline, no reply, plus-one, dietary",
    async run(ctx) {
      const run = await Run.start(ctx, roster("v01", "EV-V01", 10, 4, 10, ids("G001", "G002", "G003", "G004", "G005")));
      await run.waitVM(0.5);
      await parallel(run, [
        ["G001", "Yes, count me in! I'm vegetarian."],
        ["G002", NO],
        ["G004", "Yes, I'll come and I'm bringing my wife."],
        ["G005", "Yes please. I'm vegan."],
      ]);
      await run.waitClosed();
      await checkFinal(run, {
        lines: { G001: ["ATTENDING", 1], G002: ["DECLINED", 0], G003: ["NO_REPLY", 0], G004: ["ATTENDING", 2], G005: ["ATTENDING", 1] },
        total: 4,
        dietary: { vegan: 1, vegetarian: 1 },
        escalations: [],
      });
      const m = await run.messages();
      checkInvariants(run, m, { silentAfterInitial: ["G002"] });
      const c = ctx.checks;
      c.eq("G003 (no reply) received exactly two reminders", countKind(m, "G003", "REMINDER"), 2);
      c.ok("guests who replied before the first reminder got none", ["G001", "G004", "G005"].every((g) => countKind(m, g, "REMINDER") === 0), "a replied guest was reminded");
      c.ok("attending guests are told they are confirmed, once", ["G001", "G004", "G005"].every((g) => countKind(m, g, "CONFIRMED") === 1), ["G001", "G004", "G005"].map((g) => `${g}:${countKind(m, g, "CONFIRMED")}`).join(" "));
      c.eq("the decliner and the silent guest get no closing notice", [countKind(m, "G002", "CONFIRMED"), countKind(m, "G003", "CONFIRMED"), countKind(m, "G003", "WAITLISTED_NOTICE")], [0, 0, 0]);
      const v = await run.view();
      c.ok("GET event: closed, not open, headcount 4", v.status === "CLOSED" && !v.open && v.headcount === 4, `status=${v.status} open=${String(v.open)} headcount=${v.headcount}`);
    },
  },
  {
    id: "V02",
    title: "plus-ones count as seats; no dietary needs prints 'none'; one reminder fits the window",
    async run(ctx) {
      const run = await Run.start(ctx, roster("v02", "EV-V02", 20, 5, 8, ids("G001", "G002", "G003", "G004")));
      await run.waitVM(0.5);
      await parallel(run, [
        ["G001", "Yes! I'll bring 2 friends."],
        ["G002", "Yes, I'm coming and bringing my husband."],
        ["G003", YES_ALONE],
      ]);
      await run.waitClosed();
      const j = await checkFinal(run, {
        lines: { G001: ["ATTENDING", 3], G002: ["ATTENDING", 2], G003: ["ATTENDING", 1], G004: ["NO_REPLY", 0] },
        total: 6,
        dietary: {},
        escalations: [],
      });
      ctx.checks.ok("the dietary section ends with 'none'", /Dietary requirements:\s*\n\s*none\s*$/.test(str(j.body)), JSON.stringify(str(j.body).slice(-60)));
      const m = await run.messages();
      checkInvariants(run, m);
      ctx.checks.eq("G004 gets one reminder (the second would fall after the window)", countKind(m, "G004", "REMINDER"), 1);
    },
  },
  {
    id: "V03",
    title: "'maybe' gets one clarifying email, then a clear yes is counted",
    async run(ctx) {
      const run = await Run.start(ctx, roster("v03", "EV-V03", 10, 6, 12, ids("G001", "G002", "G003")));
      await run.waitVM(0.5);
      await parallel(run, [["G001", MAYBE], ["G002", "Hmm, not sure, maybe."], ["G003", YES]]);
      const m1 = await run.waitMessages((m) => countKind(m, "G001", "CLARIFY") === 1 && countKind(m, "G002", "CLARIFY") === 1);
      ctx.checks.ok("each unclear guest receives a clarifying email", m1 !== null, "no CLARIFY email appeared within 30 s");
      await parallel(run, [["G001", "Yes, I'll be there!"], ["G002", "Yes, I'm coming, with my partner."]]);
      await run.waitClosed();
      await checkFinal(run, {
        lines: { G001: ["ATTENDING", 1], G002: ["ATTENDING", 2], G003: ["ATTENDING", 1] },
        total: 4,
        dietary: {},
        escalations: [],
      });
      const m = await run.messages();
      checkInvariants(run, m);
      ctx.checks.ok("exactly one clarifying email each, and no reminders to guests who replied", ["G001", "G002"].every((g) => countKind(m, g, "CLARIFY") === 1 && countKind(m, g, "REMINDER") === 0), ["G001", "G002"].map((g) => `${g}: ${outKinds(m, g).join(",")}`).join(" | "));
    },
  },
  {
    id: "V04",
    title: "'maybe' then still unclear (or silent) means not attending: DECLINED | 0, VIP not escalated",
    async run(ctx) {
      const run = await Run.start(ctx, roster("v04", "EV-V04", 10, 8, 12, [{ id: "G001" }, { id: "G002" }, { id: "G003" }, { id: "G004", vip: true }]));
      await run.waitVM(0.5);
      await parallel(run, [["G001", "Maybe."], ["G002", "Not sure."], ["G003", YES_ALONE], ["G004", "Maybe, can't say yet."]]);
      const m1 = await run.waitMessages((m) => ["G001", "G002", "G004"].every((g) => countKind(m, g, "CLARIFY") === 1));
      ctx.checks.ok("each unclear guest receives a clarifying email", m1 !== null, "no CLARIFY email appeared within 30 s");
      await parallel(run, [["G001", "I really don't know yet, can't say."], ["G004", "Honestly still unsure, hard to say."]]);
      // G002 never answers the clarifying email.
      await run.waitClosed();
      await checkFinal(run, {
        lines: { G001: ["DECLINED", 0], G002: ["DECLINED", 0], G003: ["ATTENDING", 1], G004: ["DECLINED", 0] },
        total: 1,
        dietary: {},
        escalations: [],
      });
      const m = await run.messages();
      checkInvariants(run, m);
      ctx.checks.ok("no second clarification and no reminders for guests who replied", ["G001", "G002", "G004"].every((g) => countKind(m, g, "CLARIFY") === 1 && countKind(m, g, "REMINDER") === 0), ["G001", "G002", "G004"].map((g) => `${g}: ${outKinds(m, g).join(",")}`).join(" | "));
      ctx.checks.ok("an unclear VIP is not escalated (escalation is for VIPs with no reply at all)", m.filter((x) => x.kind === "ESCALATION").length === 0, "an ESCALATION was sent");
    },
  },
  {
    id: "V05",
    title: "over capacity: VIP first, then reply order, parties never split, a later smaller party may fit",
    async run(ctx) {
      // Capacity 6. Replies (in this order): G001 party of 3, G002 party of 3, G003 party of 2, G004 alone, then VIP G005 party of 2.
      // Walk order: G005 (2) fits -> 2; G001 (3) fits -> 5; G002 (3) would make 8 -> waitlisted; G003 (2) would make 7 -> waitlisted;
      // G004 (1) fits -> 6. Total 6.
      const run = await Run.start(ctx, roster("v05", "EV-V05", 6, 11, 12, [{ id: "G001" }, { id: "G002" }, { id: "G003" }, { id: "G004" }, { id: "G005", vip: true }]));
      const script: [number, string, string][] = [
        [1, "G001", "Yes, bringing 2 friends."],
        [2, "G002", "Yes, bringing 2 friends too."],
        [3, "G003", "Yes, and I'm bringing my wife."],
        [4, "G004", YES_ALONE],
        [5, "G005", "Yes, and I'm bringing one guest."],
      ];
      for (const [at, g, text] of script) {
        await run.waitVM(at);
        await run.replyOk(g, text);
      }
      await run.waitClosed();
      await checkFinal(run, {
        lines: { G001: ["ATTENDING", 3], G002: ["WAITLISTED", 0], G003: ["WAITLISTED", 0], G004: ["ATTENDING", 1], G005: ["ATTENDING", 2] },
        total: 6,
        dietary: {},
        escalations: [],
      });
      const v = await run.view();
      if (v.waitlist.length > 0) ctx.checks.eq("waitlist queue order", v.waitlist, ["G002", "G003"]);
      ctx.checks.ok("headcount never exceeds capacity", v.headcount <= 6, `headcount ${v.headcount}`);
      const m = await run.messages();
      checkInvariants(run, m);
      ctx.checks.ok(
        "waitlisted parties are told clearly they are waitlisted (once)",
        ["G002", "G003"].every((g) => countKind(m, g, "WAITLISTED_NOTICE") === 1 && m.some((x) => x.guestId === g && x.kind === "WAITLISTED_NOTICE" && /waitlist/i.test(x.subject + " " + x.body))),
        ["G002", "G003"].map((g) => `${g}: ${outKinds(m, g).join(",")}`).join(" | "),
      );
      ctx.checks.ok(
        "seated parties are told they are confirmed, and not waitlisted",
        ["G001", "G004", "G005"].every((g) => countKind(m, g, "CONFIRMED") === 1 && countKind(m, g, "WAITLISTED_NOTICE") === 0),
        ["G001", "G004", "G005"].map((g) => `${g}: ${outKinds(m, g).join(",")}`).join(" | "),
      );
    },
  },
  {
    id: "V06",
    title: "silent VIP is escalated by a separate email and not counted (EV-01)",
    async run(ctx) {
      const run = await Run.start(ctx, roster("v06", "EV-01", 10, 3, 8, [{ id: "G001" }, { id: "G002" }, { id: "G003" }, { id: "G004", vip: true }, { id: "G005", vip: true }]));
      await run.waitVM(0.5);
      await parallel(run, [["G001", YES_ALONE], ["G002", NO], ["G003", "Yes, and I'm bringing my brother."], ["G005", MAYBE]]);
      const m1 = await run.waitMessages((m) => countKind(m, "G005", "CLARIFY") === 1);
      ctx.checks.ok("the unclear VIP receives a clarifying email", m1 !== null, "no CLARIFY for G005");
      await run.replyOk("G005", "Still not sure, I can't say.");
      await run.waitClosed();
      await checkFinal(run, {
        lines: { G001: ["ATTENDING", 1], G002: ["DECLINED", 0], G003: ["ATTENDING", 2], G004: ["NO_REPLY", 0], G005: ["DECLINED", 0] },
        total: 3,
        dietary: {},
        escalations: ["G004"],
      });
      const m = await run.messages();
      checkInvariants(run, m);
      const esc = m.filter((x) => x.direction === "OUT" && x.kind === "ESCALATION");
      ctx.checks.eq("one escalation email with the exact subject", esc.map((x) => x.subject), ["[EV-01] ESCALATION [G004]"]);
      ctx.checks.ok("the escalation is a different email from the Final headcount", esc.length === 1 && !m.some((x) => x.kind === "FINAL_HEADCOUNT" && x.id === esc[0]?.id), "same message");
      await sleep(1500);
      await run.view();
      const again = await run.messages();
      ctx.checks.eq("the escalation is not re-sent later", again.filter((x) => x.kind === "ESCALATION").length, 1);
    },
  },
  {
    id: "V07",
    title: "opt-out and decline: never emailed again; the silent guest gets exactly two reminders",
    async run(ctx) {
      const run = await Run.start(ctx, roster("v07", "EV-V07", 10, 3, 9, ids("G001", "G002", "G003", "G004")));
      await run.waitVM(0.4);
      await parallel(run, [
        ["G001", "Please stop emailing me and remove me from this list."],
        ["G002", "No, sorry, I can't make it."],
        ["G003", YES_ALONE],
      ]);
      await run.waitClosed();
      await checkFinal(run, {
        lines: { G001: ["DECLINED", 0], G002: ["DECLINED", 0], G003: ["ATTENDING", 1], G004: ["NO_REPLY", 0] },
        total: 1,
        dietary: {},
        escalations: [],
      });
      const m = await run.messages();
      checkInvariants(run, m, { silentAfterInitial: ["G001", "G002"] });
      ctx.checks.eq("G004 got exactly two reminders", countKind(m, "G004", "REMINDER"), 2);
      ctx.checks.eq("G003 (replied early) got no reminders", countKind(m, "G003", "REMINDER"), 0);
    },
  },
  {
    id: "V08",
    title: "reminders: due at k x gap, never early, never after close, none after a reply, two at most",
    async run(ctx) {
      const GAP = 3;
      const WINDOW = 10;
      const run = await Run.start(ctx, roster("v08", "EV-V08", 20, GAP, WINDOW, ids("G001", "G002", "G003", "G004", "G005")));
      const early: string[] = [];
      const late: string[] = [];
      const seen = new Set<string>();
      // Each poll: (view, already fetched, gives vmBefore) -> messages -> view again (gives vmAfter).
      const poll = async (_v: ViewInfo, vmBefore: number): Promise<void> => {
        const msgs = await run.messages();
        const vmAfter = run.vmOf(await run.view());
        for (const g of run.guestIds) {
          const have = countKind(msgs, g, "REMINDER");
          for (let k = 1; k <= 2; k++) {
            const key = `${g}#${k}`;
            if (have >= k && !seen.has(key)) {
              seen.add(key);
              // The message existed by the time of this fetch, which happened before vmAfter.
              if (vmAfter < k * GAP - 0.05) early.push(`${g} reminder ${k} existed at virtual ${vmAfter.toFixed(2)}, due ${k * GAP}`);
            }
          }
        }
        // The tick runs inside the GET that produced vmBefore, so by then due reminders must exist.
        // G001..G003 never reply and must have both reminders.
        for (const g of ["G001", "G002", "G003"]) {
          for (let k = 1; k <= 2; k++) {
            if (vmBefore >= k * GAP + 2.5 && vmBefore < WINDOW - 0.5 && countKind(msgs, g, "REMINDER") < k) late.push(`${g} reminder ${k} still missing at virtual ${vmBefore.toFixed(2)} (due ${k * GAP})`);
          }
        }
      };
      await run.waitVM(1, poll);
      await run.replyOk("G005", NO);
      await run.waitVM(4.5, poll);
      await run.replyOk("G004", YES_ALONE);
      await run.waitClosed(poll);
      await checkFinal(run, {
        lines: { G001: ["NO_REPLY", 0], G002: ["NO_REPLY", 0], G003: ["NO_REPLY", 0], G004: ["ATTENDING", 1], G005: ["DECLINED", 0] },
        total: 1,
        dietary: {},
        escalations: [],
      });
      const m = await run.messages();
      checkInvariants(run, m, { silentAfterInitial: ["G005"] });
      const c = ctx.checks;
      c.eq("silent guests each got exactly two reminders (a third would be at 3 x gap)", ["G001", "G002", "G003"].map((g) => countKind(m, g, "REMINDER")), [2, 2, 2]);
      c.eq("G004 got one reminder (before replying) and none after", countKind(m, "G004", "REMINDER"), 1);
      c.eq("G005 (declined at 1) got none", countKind(m, "G005", "REMINDER"), 0);
      c.ok("no reminder was seen before its due time", early.length === 0, early.slice(0, 3).join("; "));
      c.ok("reminders were sent promptly once due", late.length === 0, late.slice(0, 3).join("; "));
      const finalIdx = m.findIndex((x) => x.kind === "FINAL_HEADCOUNT");
      c.ok("reminders precede the Final headcount email", finalIdx > m.map((x) => x.kind).lastIndexOf("REMINDER"), "a reminder was listed after the Final headcount");
    },
  },
  {
    id: "V09",
    title: "reminder gap not shorter than the window: no reminders, and the upload warns",
    async run(ctx) {
      const run = await Run.start(ctx, roster("v09", "EV-V09", 10, 10, 6, ids("G001", "G002", "G003")));
      ctx.checks.ok("upload carries a warning about reminders never firing", run.warnings.some((w) => /remind|gap/i.test(str(w.message))), `warnings: ${JSON.stringify(run.warnings).slice(0, 200)}`);
      await run.waitVM(1);
      await run.replyOk("G003", YES_ALONE);
      await run.waitClosed();
      await checkFinal(run, {
        lines: { G001: ["NO_REPLY", 0], G002: ["NO_REPLY", 0], G003: ["ATTENDING", 1] },
        total: 1,
        dietary: {},
        escalations: [],
      });
      const m = await run.messages();
      checkInvariants(run, m);
      ctx.checks.eq("no reminders at all", m.filter((x) => x.kind === "REMINDER").length, 0);
    },
  },
  {
    id: "V10",
    title: "dietary summary counts people, only seated ones",
    async run(ctx) {
      const run = await Run.start(ctx, roster("v10", "EV-V10", 20, 8, 10, ids("G001", "G002", "G003", "G004", "G005", "G006")));
      await run.waitVM(0.5);
      await parallel(run, [
        ["G001", "Yes, I'll come. I'm vegetarian."],
        ["G002", "Yes, bringing my wife. I'm vegetarian and she is vegan."],
        ["G003", "Yes please. I have a nut allergy."],
        ["G004", "Yes, count me in. I need gluten-free food."],
        ["G005", "Sorry, I can't come. I'm vegan though!"],
        ["G006", "Yes, bringing one friend. We are both halal."],
      ]);
      await run.waitClosed();
      await checkFinal(run, {
        lines: { G001: ["ATTENDING", 1], G002: ["ATTENDING", 2], G003: ["ATTENDING", 1], G004: ["ATTENDING", 1], G005: ["DECLINED", 0], G006: ["ATTENDING", 2] },
        total: 7,
        dietary: { "gluten-free": 1, halal: 2, "nut allergy": 1, vegan: 1, vegetarian: 2 },
        escalations: [],
      });
      checkInvariants(run, await run.messages(), { silentAfterInitial: ["G005"] });
    },
  },
  {
    id: "V11",
    title: "the same event id uploaded twice in a row: two separate runs, nothing mixed",
    async run(ctx) {
      const eventId = "EV-V11";
      const a = await Run.start(ctx, roster("v11a", eventId, 5, 3, 8, ids("G001", "G002", "G003")));
      const b = await Run.start(ctx, roster("v11b", eventId, 5, 3, 8, ids("G001", "G002", "G003")));
      ctx.checks.ok("the two uploads are different runs", a.runId !== b.runId && a.runId !== "" && b.runId !== "", `${a.runId} vs ${b.runId}`);
      await a.waitVM(0.5);
      // Interleave the replies so a service that keys by event id would mix them up.
      await a.replyOk("G001", "Yes, just me.");
      await b.replyOk("G001", "Sorry, I can't make it.");
      await b.replyOk("G002", "Yes, bringing my wife.");
      await a.replyOk("G002", "No, I won't be able to come.");
      await b.replyOk("G003", "Yes, I'll be there.");
      await Promise.all([a.waitClosed(), b.waitClosed()]);
      await checkFinal(a, { lines: { G001: ["ATTENDING", 1], G002: ["DECLINED", 0], G003: ["NO_REPLY", 0] }, total: 1, dietary: {}, escalations: [] });
      await checkFinal(b, { lines: { G001: ["DECLINED", 0], G002: ["ATTENDING", 2], G003: ["ATTENDING", 1] }, total: 3, dietary: {}, escalations: [] });
      const [ma, mb] = await Promise.all([a.messages(), b.messages()]);
      checkInvariants(a, ma, { silentAfterInitial: ["G002"] });
      checkInvariants(b, mb, { silentAfterInitial: ["G001"] });
      ctx.checks.eq("run A mailbox holds only its own two replies", ma.filter((x) => x.direction === "IN").length, 2);
      ctx.checks.eq("run B mailbox holds only its own three replies", mb.filter((x) => x.direction === "IN").length, 3);
      const list = await ctx.api.get("/api/events?limit=200&tick=0");
      const listed = arr(obj(list.json).events).map((e) => str(obj(e).runId));
      ctx.checks.ok("both runs are listed", listed.includes(a.runId) && listed.includes(b.runId), `list status ${list.status}, ${listed.length} runs`);
      const fa = await a.final();
      const fb = await b.final();
      ctx.checks.ok("the two final emails are different documents", str(obj(fa.json).body) !== str(obj(fb.json).body), "identical final bodies");
    },
  },
  {
    id: "V12",
    title: "a reply after the window closed is stored but changes nothing",
    async run(ctx) {
      const run = await Run.start(ctx, roster("v12", "EV-V12", 5, 3, 6, ids("G001", "G002")));
      await run.waitVM(0.5);
      await run.replyOk("G001", YES_ALONE);
      await run.waitClosed();
      const before = await checkFinal(run, { lines: { G001: ["ATTENDING", 1], G002: ["NO_REPLY", 0] }, total: 1, dietary: {}, escalations: [] });
      const mBefore = await run.messages();
      const late = await run.reply("G002", "Yes! I'm coming after all, bringing 3 friends.");
      const lj = obj(late.json);
      ctx.checks.ok("the late reply is accepted without error and flagged as late", late.status === 200 && lj.ok === true && (lj.late === true || lj.matched === false), `status ${late.status}: ${late.text.slice(0, 200)}`);
      await sleep(800);
      const after = await run.final();
      ctx.checks.eq("the final email is unchanged", str(obj(after.json).body), str(before.body));
      ctx.checks.eq("the parsed final is unchanged", obj(after.json).lines, before.lines);
      const mAfter = await run.messages();
      ctx.checks.eq("no new outbound email after the late reply", mAfter.filter((x) => x.direction === "OUT").length, mBefore.filter((x) => x.direction === "OUT").length);
      ctx.checks.eq("still exactly one Final headcount email", mAfter.filter((x) => x.kind === "FINAL_HEADCOUNT").length, 1);
      ctx.checks.ok("the late reply is stored and visible in the mail room", mAfter.some((x) => x.direction === "IN" && x.guestId === "G002"), "no inbound message from G002");
      const v = await run.view();
      ctx.checks.eq("headcount still 1", v.headcount, 1);
    },
  },
  {
    id: "V13",
    title: "host override on a silent VIP, close now, then override refused; cancel stops everything",
    async run(ctx) {
      const run = await Run.start(ctx, roster("v13", "EV-V13", 6, 20, 30, [{ id: "G001" }, { id: "G002", vip: true }, { id: "G003" }]));
      await run.waitVM(0.5);
      await parallel(run, [["G001", YES_ALONE], ["G003", NO]]);
      const ov = await ctx.api.postJson(run.path("/override"), { guest_id: "G002", seats: 2, reason: "Confirmed by phone" });
      ctx.checks.ok("override accepted", ov.status === 200 && obj(ov.json).ok === true, `status ${ov.status}: ${ov.text.slice(0, 200)}`);
      const bad = await ctx.api.postJson(run.path("/override"), { guest_id: "G002", seats: -3, reason: "x" });
      ctx.checks.eq("a negative seat count is rejected with 400", bad.status, 400);
      const unknown = await ctx.api.postJson(run.path("/override"), { guest_id: "G404", seats: 1, reason: "Checking an unknown guest" });
      ctx.checks.ok("an unknown guest is rejected (4xx, not 2xx and not 500)", unknown.status >= 400 && unknown.status < 500, `status ${unknown.status}`);
      const close = await ctx.api.send("POST", run.path("/close"));
      ctx.checks.ok("close now answers 200", close.status === 200 && obj(close.json).ok === true, `status ${close.status}: ${close.text.slice(0, 200)}`);
      await checkFinal(run, { lines: { G001: ["ATTENDING", 1], G002: ["ATTENDING", 2], G003: ["DECLINED", 0] }, total: 3, dietary: {}, escalations: [] });
      const m = await run.messages();
      checkInvariants(run, m, { silentAfterInitial: ["G003"] });
      const late = await ctx.api.postJson(run.path("/override"), { guest_id: "G003", seats: 1, reason: "too late" });
      ctx.checks.ok("override after close is refused", late.status >= 400 && late.status < 500, `status ${late.status}`);
      const again = await ctx.api.send("POST", run.path("/close"));
      ctx.checks.ok("closing twice never produces a second email", again.status !== 500 && (await run.messages()).filter((x) => x.kind === "FINAL_HEADCOUNT").length === 1, `status ${again.status}`);

      // Cancel: a second run that is cancelled straight away.
      const cancelRun = await Run.start(ctx, roster("v13c", "EV-V13C", 5, 2, 30, ids("G001", "G002")));
      const cancel = await ctx.api.send("POST", cancelRun.path("/cancel"));
      ctx.checks.ok("cancel answers 200", cancel.status === 200 && obj(cancel.json).ok === true, `status ${cancel.status}: ${cancel.text.slice(0, 200)}`);
      const v = await cancelRun.view();
      ctx.checks.ok("a cancelled run is not open", v.status === "CANCELLED" && !v.open, `status=${v.status} open=${String(v.open)}`);
      const m1 = await cancelRun.messages();
      await sleep(3500);
      await cancelRun.view();
      const m2 = await cancelRun.messages();
      ctx.checks.eq("a cancelled run sends nothing more", m2.filter((x) => x.direction === "OUT").length, m1.filter((x) => x.direction === "OUT").length);
      ctx.checks.eq("a cancelled run never sends a Final headcount", m2.filter((x) => x.kind === "FINAL_HEADCOUNT").length, 0);
    },
  },
  {
    id: "V14",
    title: "a decliner who writes again inside the window is counted (and not emailed in between)",
    async run(ctx) {
      const run = await Run.start(ctx, roster("v14", "EV-V14", 5, 8, 12, ids("G001", "G002")));
      await run.waitVM(0.5);
      await parallel(run, [["G001", NO], ["G002", YES_ALONE]]);
      await run.waitVM(3);
      await run.replyOk("G001", "Actually I can come after all, just me.");
      await run.waitClosed();
      await checkFinal(run, { lines: { G001: ["ATTENDING", 1], G002: ["ATTENDING", 1] }, total: 2, dietary: {}, escalations: [] });
      const m = await run.messages();
      checkInvariants(run, m);
      ctx.checks.ok("G001 got no reminder or clarification at any point", countKind(m, "G001", "REMINDER") === 0 && countKind(m, "G001", "CLARIFY") === 0, outKinds(m, "G001").join(","));
    },
  },
  {
    id: "V15",
    title: "more guests than seats: warning at upload, whole parties only",
    async run(ctx) {
      // Capacity 3, five guests. G001 party of 3 replies first and takes everything; G002 and G003 (1 seat each) are waitlisted.
      const run = await Run.start(ctx, roster("v15", "EV-V15", 3, 4, 10, ids("G001", "G002", "G003", "G004", "G005")));
      ctx.checks.ok("upload warns that the roster is larger than the venue", run.warnings.length > 0, "no warnings returned");
      await run.waitVM(1);
      await run.replyOk("G001", "Yes, bringing 2 friends.");
      await run.waitVM(2);
      await run.replyOk("G002", YES_ALONE);
      await run.waitVM(3);
      await run.replyOk("G003", YES_ALONE);
      await run.waitClosed();
      await checkFinal(run, {
        lines: { G001: ["ATTENDING", 3], G002: ["WAITLISTED", 0], G003: ["WAITLISTED", 0], G004: ["NO_REPLY", 0], G005: ["NO_REPLY", 0] },
        total: 3,
        dietary: {},
        escalations: [],
      });
      const m = await run.messages();
      checkInvariants(run, m);
      ctx.checks.eq("silent guests got two reminders each", [countKind(m, "G004", "REMINDER"), countKind(m, "G005", "REMINDER")], [2, 2]);
    },
  },
  {
    id: "V16",
    title: "reply plumbing: duplicate message id, alternate field names, sender-address lookup",
    async run(ctx) {
      const run = await Run.start(ctx, roster("v16", "EV-V16", 5, 8, 8, ids("G001", "G002", "G003")));
      await run.waitVM(0.5);
      const first = await run.reply("G001", "Yes, bringing my wife.", { message_id: "dup-1@example.com" });
      ctx.checks.ok("first copy accepted", first.status === 200 && obj(first.json).ok === true, `status ${first.status}: ${first.text.slice(0, 200)}`);
      const second = await run.reply("G001", "Yes, bringing my wife.", { message_id: "dup-1@example.com" });
      const sj = obj(second.json);
      ctx.checks.ok("the duplicate is recognised and not counted twice", second.status === 200 && (sj.duplicate === true || sj.matched === false), `status ${second.status}: ${second.text.slice(0, 200)}`);
      const alt = await ctx.api.postJson(run.path("/replies"), { guestId: "G002", text: YES_ALONE, messageId: "alt-1@example.com" });
      ctx.checks.ok("guestId/text/messageId field names are accepted", alt.status === 200 && obj(alt.json).ok === true, `status ${alt.status}: ${alt.text.slice(0, 200)}`);
      const byAddr = await ctx.api.postJson(run.path("/replies"), { from: run.emailOf("G003").toUpperCase(), subject: "Re: [EV-V16] RSVP", body: YES_ALONE });
      ctx.checks.ok("a reply can be matched by the sender's address", byAddr.status === 200 && obj(byAddr.json).ok === true && obj(byAddr.json).matched === true && obj(byAddr.json).guestId === "G003", `status ${byAddr.status}: ${byAddr.text.slice(0, 200)}`);
      await run.waitClosed();
      await checkFinal(run, { lines: { G001: ["ATTENDING", 2], G002: ["ATTENDING", 1], G003: ["ATTENDING", 1] }, total: 4, dietary: {}, escalations: [] });
      const m = await run.messages();
      checkInvariants(run, m);
      ctx.checks.eq("the duplicated reply is stored once", m.filter((x) => x.direction === "IN" && x.guestId === "G001").length, 1);
    },
  },
  {
    id: "V17",
    title: "an out-of-office auto-reply is not a reply",
    async run(ctx) {
      const run = await Run.start(ctx, roster("v17", "EV-V17", 5, 3, 7, ids("G001", "G002")));
      await run.waitVM(0.5);
      const auto = await run.reply("G001", "I am out of the office until Monday and will reply when I return. This is an automatic reply.", { subject: "Automatic reply: Out of Office", headers: { "Auto-Submitted": "auto-replied" } });
      const aj = obj(auto.json);
      ctx.checks.ok("the auto-reply is recognised and not treated as an answer", auto.status === 200 && aj.ok === true && aj.matched === false, `status ${auto.status}: ${auto.text.slice(0, 200)}`);
      await run.replyOk("G002", YES_ALONE);
      await run.waitClosed();
      await checkFinal(run, { lines: { G001: ["NO_REPLY", 0], G002: ["ATTENDING", 1] }, total: 1, dietary: {}, escalations: [] });
      const m = await run.messages();
      checkInvariants(run, m);
      ctx.checks.eq("the auto-replying guest is still reminded (no real reply yet), twice", countKind(m, "G001", "REMINDER"), 2);
      ctx.checks.eq("no clarifying email was sent for an auto-reply", countKind(m, "G001", "CLARIFY"), 0);
    },
  },
  {
    id: "V18",
    title: "quoted text in a reply is ignored; only the new words count",
    async run(ctx) {
      const quote = "\n\nOn Mon, 12 Oct 2026 at 10:00, Basil & Brass Events <rsvp@example.com> wrote:\n> Hello, will you attend? Are you bringing anyone? Do you have any dietary requirements such as vegetarian, vegan or gluten-free? Please reply with the details.\n> Thanks, the events team";
      const run = await Run.start(ctx, roster("v18", "EV-V18", 5, 8, 8, ids("G001", "G002")));
      await run.waitVM(0.5);
      await parallel(run, [["G001", `Yes, I'll be there!${quote}`], ["G002", `No thanks, I can't make it.${quote}`]]);
      await run.waitClosed();
      await checkFinal(run, { lines: { G001: ["ATTENDING", 1], G002: ["DECLINED", 0] }, total: 1, dietary: {}, escalations: [] });
      checkInvariants(run, await run.messages(), { silentAfterInitial: ["G002"] });
    },
  },
];
