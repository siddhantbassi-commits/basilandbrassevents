/** A scripted run against the API: upload, virtual-time waits, replies, message and final checks. */
import { Checks } from "./check";
import { Api, Obj, Resp, arr, isObj, num, obj, sleep, str } from "./http";
import { SimpleRoster, buildSimple, guestEmail, hostEmailOf, Mutation } from "./xlsx-builder";
import { Status, parseFinalBody } from "./email-parse";

export class Abort extends Error {}

export interface Ctx {
  api: Api;
  checks: Checks;
  /** clock_speed sent with every upload: virtual minutes per real minute. */
  speed: number;
  verbose: boolean;
}

export interface ViewInfo {
  status: string;
  open: boolean;
  now: number;
  startedAt: number;
  closesAt: number;
  headcount: number;
  guests: { guestId: string; status: string; seats: number }[];
  waitlist: string[];
  raw: Obj;
}

export function readView(json: unknown): ViewInfo | null {
  if (!isObj(json) || json.ok !== true) return null;
  const run = obj(json.run);
  const outcome = obj(json.outcome);
  const startedAt = num(run.startedAt) || num(json.startedAt);
  const closesAt = num(run.closesAt) || num(json.closesAt);
  const guests = arr(json.guests).map((g) => ({ guestId: str(obj(g).guestId), status: str(obj(g).status), seats: num(obj(g).seats) }));
  const rowGuests = arr(outcome.rows).map((g) => ({ guestId: str(obj(g).guestId), status: str(obj(g).status), seats: num(obj(g).seats) }));
  return {
    status: str(json.status) || str(run.phase),
    open: json.open === true,
    now: num(json.now),
    startedAt,
    closesAt,
    headcount: Number.isFinite(num(json.headcount)) ? num(json.headcount) : num(outcome.totalHeadcount),
    guests: guests.length > 0 ? guests : rowGuests,
    waitlist: arr(outcome.waitlist).map((w) => str(obj(w).guestId)),
    raw: json,
  };
}

export interface Msg {
  id: string;
  guestId: string | null;
  direction: string;
  kind: string;
  to: string;
  from: string;
  subject: string;
  body: string;
  status: string;
  at: number;
  error: string;
}

export function readMessages(json: unknown): Msg[] | null {
  if (!isObj(json) || !Array.isArray(json.messages)) return null;
  return json.messages.map((m) => {
    const o = obj(m);
    return {
      id: str(o.id),
      guestId: typeof o.guestId === "string" ? o.guestId : null,
      direction: str(o.direction),
      kind: str(o.kind),
      to: str(o.to),
      from: str(o.from),
      subject: str(o.subject),
      body: str(o.body),
      status: str(o.status),
      at: num(o.at),
      error: str(o.error),
    };
  });
}

export const outKinds = (msgs: Msg[], guestId: string): string[] => msgs.filter((m) => m.direction === "OUT" && m.guestId === guestId).map((m) => m.kind);
export const countKind = (msgs: Msg[], guestId: string, kind: string): number => outKinds(msgs, guestId).filter((k) => k === kind).length;

export class Run {
  runId = "";
  startedAt = 0;
  warnings: Obj[] = [];
  uploadResp: Resp | null = null;
  readonly eventId: string;
  readonly guestIds: string[];

  private constructor(readonly ctx: Ctx, readonly spec: SimpleRoster) {
    this.eventId = spec.eventId;
    this.guestIds = spec.guests.map((g) => g.id);
  }

  get host(): string {
    return (this.spec.hostEmail ?? hostEmailOf(this.spec.tag)).toLowerCase();
  }
  emailOf(guestId: string): string {
    return guestEmail(this.spec.tag, guestId);
  }

  /** Real milliseconds for one virtual minute. */
  get msPerVm(): number {
    return 60_000 / this.ctx.speed;
  }

  static async start(ctx: Ctx, spec: SimpleRoster, mutations: Mutation[] = []): Promise<Run> {
    const run = new Run(ctx, spec);
    const bytes = await buildSimple(spec, ...mutations);
    const res = await ctx.api.uploadMultipart(`/api/events?mail_mode=sandbox&clock_speed=${ctx.speed}`, bytes, { field: "roster" });
    run.uploadResp = res;
    const j = obj(res.json);
    const okUpload = ctx.checks.ok(`${spec.eventId}: upload returns 201`, res.status === 201 && j.ok === true && typeof j.runId === "string", `status ${res.status}: ${res.text.slice(0, 300)}`);
    if (!okUpload) throw new Abort(`upload failed (${res.status}): ${str(j.message) || res.text.slice(0, 200)}`);
    run.runId = str(j.runId);
    run.warnings = arr(j.warnings).filter(isObj);
    ctx.checks.ok(`${spec.eventId}: upload reports eventId, guestCount, mailMode`, j.eventId === spec.eventId && j.guestCount === spec.guests.length && j.mailMode === "sandbox", `eventId=${str(j.eventId)} guestCount=${String(j.guestCount)} mailMode=${str(j.mailMode)}`);
    ctx.checks.ok(`${spec.eventId}: firstEmailsSent counts every guest`, num(j.firstEmailsSent) === spec.guests.length, `firstEmailsSent=${String(j.firstEmailsSent)} for ${spec.guests.length} guests`);
    const v = await run.view();
    run.startedAt = v.startedAt;
    return run;
  }

  path(suffix = ""): string {
    return `/api/events/${this.runId}${suffix}`;
  }

  async view(): Promise<ViewInfo> {
    const res = await this.ctx.api.get(this.path());
    const v = readView(res.json);
    if (res.status !== 200 || !v) throw new Abort(`GET ${this.path()} gave ${res.status}: ${res.text.slice(0, 200)}`);
    return v;
  }

  vmOf(v: ViewInfo): number {
    return (v.now - v.startedAt) / 60_000;
  }

  async vm(): Promise<number> {
    return this.vmOf(await this.view());
  }

  /** Poll (which also drives the lazy tick) until virtual time reaches `target` minutes after the start. */
  async waitVM(target: number, onPoll?: (v: ViewInfo, vm: number) => Promise<void>): Promise<ViewInfo> {
    const deadline = Date.now() + target * this.msPerVm + 60_000;
    for (;;) {
      const v = await this.view();
      const vm = this.vmOf(v);
      if (onPoll) await onPoll(v, vm);
      if (vm >= target || v.status === "CLOSED" || v.status === "CANCELLED") return v;
      if (Date.now() > deadline) throw new Abort(`virtual clock did not reach ${target} minutes (at ${vm.toFixed(2)}); is clock_speed honoured?`);
      await sleep(Math.min(400, Math.max(50, (target - vm) * this.msPerVm)));
    }
  }

  async waitClosed(onPoll?: (v: ViewInfo, vm: number) => Promise<void>): Promise<ViewInfo> {
    const deadline = Date.now() + this.spec.windowMinutes * this.msPerVm + 75_000;
    for (;;) {
      const v = await this.view();
      if (onPoll) await onPoll(v, this.vmOf(v));
      if (v.status === "CLOSED" || v.status === "CANCELLED") return v;
      if (Date.now() > deadline) throw new Abort(`the run did not close in time (status ${v.status}, virtual ${this.vmOf(v).toFixed(2)} of ${this.spec.windowMinutes} minutes)`);
      await sleep(350);
    }
  }

  async reply(guestId: string, body: string, extra: Obj = {}): Promise<Resp> {
    const res = await this.ctx.api.postJson(this.path("/replies"), { guest_id: guestId, body, ...extra });
    return res;
  }

  /** Reply and record the check that the service accepted it. */
  async replyOk(guestId: string, body: string, extra: Obj = {}): Promise<Resp> {
    const res = await this.reply(guestId, body, extra);
    this.ctx.checks.ok(`reply from ${guestId} accepted`, res.status === 200 && obj(res.json).ok === true, `status ${res.status}: ${res.text.slice(0, 250)}`);
    return res;
  }

  async messages(query = ""): Promise<Msg[]> {
    const res = await this.ctx.api.get(this.path(`/messages${query}`));
    const m = readMessages(res.json);
    if (res.status !== 200 || !m) throw new Abort(`GET messages gave ${res.status}: ${res.text.slice(0, 200)}`);
    return m;
  }

  /** Wait (driving the lazy tick) until a predicate over the messages holds. */
  async waitMessages(pred: (m: Msg[]) => boolean, timeoutMs = 30_000): Promise<Msg[] | null> {
    const end = Date.now() + timeoutMs;
    for (;;) {
      await this.view();
      const m = await this.messages();
      if (pred(m)) return m;
      if (Date.now() > end) return null;
      await sleep(400);
    }
  }

  final(): Promise<Resp> {
    return this.ctx.api.get(this.path("/final"));
  }
}

// ------------------------------------------------------------------ checks over a closed run

export interface ExpectedFinal {
  /** One entry for EVERY guest of the roster. */
  lines: Record<string, [Status, number]>;
  total: number;
  dietary: Record<string, number>;
  /** Exact set of escalated guest ids ([] means none). */
  escalations: string[];
}

export async function checkFinal(run: Run, exp: ExpectedFinal): Promise<Obj> {
  const c = run.ctx.checks;
  const res = await run.final();
  const j = obj(res.json);
  c.ok("GET /final answers 200 and closed:true", res.status === 200 && j.ok === true && j.closed === true, `status ${res.status}: ${res.text.slice(0, 250)}`);
  if (j.closed !== true) return j;
  c.eq("final email subject", str(j.subject), `[${run.eventId}] Final headcount`);
  const body = str(j.body);
  const parsed = parseFinalBody(body);
  c.ok("final email layout matches the brief exactly", parsed.formatIssues.length === 0, parsed.formatIssues.join("; "));
  c.eq("guest lines are in roster order", parsed.lines.map((l) => l.guestId), run.guestIds);
  for (const id of run.guestIds) {
    const want = exp.lines[id];
    const got = parsed.lines.find((l) => l.guestId === id);
    if (!want) continue;
    c.ok(`${id}: ${want[0]} | ${want[1]}`, got?.status === want[0] && got?.seats === want[1], `expected ${want[0]} | ${want[1]}, email says ${got ? `${got.status} | ${got.seats}` : "(no line)"}`);
  }
  c.eq("Total headcount", parsed.total, exp.total);
  c.eq("dietary counts", sortKeys(parsed.dietary), sortKeys(exp.dietary));
  c.eq("dietary labels are sorted", parsed.dietaryLabelsInOrder, [...parsed.dietaryLabelsInOrder].sort());
  // The API's own parsed fields must agree with the raw email.
  const apiLines = arr(j.lines).map((l) => `${str(obj(l).guestId)}|${str(obj(l).status)}|${String(obj(l).seats)}`);
  c.eq("API 'lines' agree with the email text", apiLines, parsed.lines.map((l) => `${l.guestId}|${l.status}|${l.seats}`));
  c.eq("API 'totalHeadcount' agrees with the email text", j.totalHeadcount, parsed.total);
  c.eq("API 'dietary' agrees with the email text", sortKeys(obj(j.dietary)), sortKeys(parsed.dietary));
  const esc = arr(j.escalations).map((e) => str(obj(e).guestId)).sort();
  c.eq("escalated guests", esc, [...exp.escalations].sort());
  for (const e of arr(j.escalations)) c.eq(`escalation subject for ${str(obj(e).guestId)}`, str(obj(e).subject), `[${run.eventId}] ESCALATION [${str(obj(e).guestId)}]`);
  const total = parsed.lines.reduce((n, l) => n + (l.status === "ATTENDING" ? l.seats : 0), 0);
  c.eq("total equals the seats on the ATTENDING lines", parsed.total, total);
  c.ok("DECLINED, WAITLISTED and NO_REPLY always print 0", parsed.lines.every((l) => l.status === "ATTENDING" || l.seats === 0), "a non-attending line has seats > 0");
  return j;
}

function sortKeys(o: Obj | Record<string, number>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
}

export interface InvariantOpts {
  /** Guests who declined or opted out: their only outbound message may be the first email. */
  silentAfterInitial?: string[];
  /** Expect exactly one Final headcount email (default true). */
  finalSent?: boolean;
  /** Expect an INITIAL for every guest exactly once (default true). */
  allInitial?: boolean;
}

const ALLOWED_OUT = new Set(["INITIAL", "REMINDER", "CLARIFY", "CONFIRMED", "WAITLISTED_NOTICE", "FINAL_HEADCOUNT", "ESCALATION", "ROSTER_PROBLEM"]);

/** The rules from the brief that must hold in EVERY run, whatever the scenario. */
export function checkInvariants(run: Run, msgs: Msg[], opts: InvariantOpts = {}): void {
  const c = run.ctx.checks;
  const out = msgs.filter((m) => m.direction === "OUT");
  const guestEmails = new Set(run.guestIds.map((g) => run.emailOf(g).toLowerCase()));
  c.ok("every outbound subject starts with the event id", out.every((m) => m.subject.startsWith(`[${run.eventId}]`)), `bad subjects: ${out.filter((m) => !m.subject.startsWith(`[${run.eventId}]`)).map((m) => m.subject).slice(0, 3).join(" | ")}`);
  c.ok("mail goes only to guests of this run or its host", out.every((m) => guestEmails.has(m.to.toLowerCase()) || m.to.toLowerCase() === run.host), `stray recipients: ${out.filter((m) => !guestEmails.has(m.to.toLowerCase()) && m.to.toLowerCase() !== run.host).map((m) => m.to).slice(0, 3).join(", ")}`);
  c.ok("sandbox run: nothing was really sent and nothing failed", out.every((m) => m.status === "sandboxed"), `statuses: ${[...new Set(out.map((m) => m.status))].join(", ")}; ${out.filter((m) => m.status !== "sandboxed").slice(0, 2).map((m) => `${m.kind}->${m.to} ${m.status}: ${m.error}`).join(" | ")}`);
  c.ok("no acknowledgement or unknown outbound kinds", out.every((m) => ALLOWED_OUT.has(m.kind)), `kinds: ${[...new Set(out.map((m) => m.kind))].join(", ")}`);
  if (opts.allInitial !== false) {
    c.ok("every guest got exactly one first email", run.guestIds.every((g) => countKind(msgs, g, "INITIAL") === 1), run.guestIds.map((g) => `${g}:${countKind(msgs, g, "INITIAL")}`).join(" "));
  }
  c.ok("at most two reminders per guest", run.guestIds.every((g) => countKind(msgs, g, "REMINDER") <= 2), run.guestIds.map((g) => `${g}:${countKind(msgs, g, "REMINDER")}`).join(" "));
  c.ok("at most one clarifying email per guest", run.guestIds.every((g) => countKind(msgs, g, "CLARIFY") <= 1), run.guestIds.map((g) => `${g}:${countKind(msgs, g, "CLARIFY")}`).join(" "));
  const finals = out.filter((m) => m.kind === "FINAL_HEADCOUNT");
  if (opts.finalSent !== false) {
    c.eq("exactly one Final headcount email, to the host", finals.map((m) => m.to.toLowerCase()), [run.host]);
    c.ok("the Final headcount email is not also sent to guests", finals.every((m) => m.guestId === null), "FINAL_HEADCOUNT attached to a guest");
  } else {
    c.eq("no Final headcount email", finals.length, 0);
  }
  for (const g of opts.silentAfterInitial ?? []) {
    c.eq(`${g} is never emailed again after the first email`, outKinds(msgs, g), ["INITIAL"]);
  }
  const esc = out.filter((m) => m.kind === "ESCALATION");
  c.ok("escalations go to the host only", esc.every((m) => m.to.toLowerCase() === run.host), `to: ${esc.map((m) => m.to).join(", ")}`);
}
