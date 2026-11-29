/**
 * Test harness for the service: a real in-memory Postgres (PGlite with every migration), the real engine, a scripted
 * (or real, rules-only) reader, a fake SMTP transport, a fake IMAP inbox and a clock the test moves by hand.
 */
import * as engine from "../../src/lib/engine/api";
import { parseFinalEmail } from "../../src/lib/engine/api";
import * as realReader from "../../src/lib/ai/port";
import { createMigratedPglite } from "../../src/lib/db";
import type { Db } from "../../src/lib/db/port";
import { createStore, type Store } from "../../src/lib/db/store";
import { getEnv, type AppEnv } from "../../src/lib/env";
import type { InboundMail, Inbox, MailTransport, OutboundMail, ImapCursor } from "../../src/lib/mail/types";
import { createService, type Service, type ServiceDeps, type SubmitResult } from "../../src/lib/app/service";
import type { ReaderApi, EngineApi } from "../../src/lib/app/deps";
import type { Intent, Reading } from "../../src/lib/types";
import { buildRosterXlsx, type GuestInput, type EventInput } from "../helpers/xlsx";

export const T0 = Date.UTC(2026, 10, 30, 6, 0, 0);
export const MIN = 60_000;
export const SMTP_USER = "basilbrass@gmail.com";

export class Clock {
  t = T0;
  now = (): number => this.t;
  advance(ms: number): void { this.t += ms; }
  advanceMin(m: number): void { this.t += m * MIN; }
}

export class FakeTransport implements MailTransport {
  configured = true;
  sent: OutboundMail[] = [];
  /** Return an Error to make that send fail. */
  failWhen: ((m: OutboundMail) => Error | null) | null = null;
  async send(mail: OutboundMail): Promise<{ messageId: string }> {
    const err = this.failWhen?.(mail) ?? null;
    if (err) throw err;
    this.sent.push(mail);
    return { messageId: mail.messageId };
  }
  to(addr: string): OutboundMail[] { return this.sent.filter((m) => m.to === addr); }
  subjects(): string[] { return this.sent.map((m) => m.subject); }
}

export class FakeInbox implements Inbox {
  configured = true;
  mails: InboundMail[] = [];
  seen = new Set<number>();
  fail: Error | null = null;
  nextUid = 1;
  fetchCalls = 0;
  add(partial: Partial<InboundMail> & { from: string }): InboundMail {
    const mail: InboundMail = {
      uid: this.nextUid++, messageId: `<in.${this.nextUid}.${Math.random().toString(36).slice(2)}@mail.test>`, inReplyTo: null, references: [],
      fromName: "", to: [], cc: [], deliveredTo: [], subject: "Re: invitation", text: "", truncated: false, date: null, receivedAt: null, headers: {},
      ...partial,
    };
    this.mails.push(mail);
    return mail;
  }
  async fetchNew(cursor: ImapCursor | null, max: number): Promise<{ mails: InboundMail[]; uidValidity: string }> {
    this.fetchCalls += 1;
    if (this.fail) throw this.fail;
    const list = cursor ? this.mails.filter((m) => m.uid > cursor.lastUid) : this.mails.filter((m) => !this.seen.has(m.uid));
    return { mails: list.slice(0, max), uidValidity: "1" };
  }
  async markSeen(uids: number[]): Promise<void> { for (const u of uids) this.seen.add(u); }
}

// ---- a scripted reader: the text of the reply says what the "model" understood, so tests are deterministic

export function reading(intent: Intent, extra: number | null = null, o: { ambiguous?: boolean; dietary?: Reading["dietary"]; confidence?: number } = {}): Reading {
  return {
    intent, extraSeats: intent === "COMING" ? extra : null, extraSeatsAmbiguous: o.ambiguous ?? false, dietary: o.dietary ?? [],
    confidence: o.confidence ?? 0.95, source: "gemini", rationale: `scripted: ${intent}`, model: "fake-model",
  };
}

/** "YES 2 vegan" -> coming with 2 extra, 1 vegan. "YES FAMILY" -> coming, count ambiguous. NO, STOP, MAYBE, OOO. */
export function scripted(text: string): Reading {
  const t = text.trim().toUpperCase();
  if (t.startsWith("STOP")) return reading("OPT_OUT");
  if (t.startsWith("NO")) return reading("DECLINING");
  if (t.startsWith("MAYBE")) return reading("UNCLEAR", null, { confidence: 0.4 });
  if (t.startsWith("OOO")) return reading("AUTO_REPLY");
  if (t.startsWith("YES FAMILY")) return reading("COMING", null, { ambiguous: true });
  const m = /^YES(?: (\d+))?(?: (VEGAN|VEG|NUT))?/.exec(t);
  if (m) {
    const diet = m[2] === "VEGAN" ? [{ label: "vegan", count: 1 }] : m[2] === "VEG" ? [{ label: "vegetarian", count: 1 }] : m[2] === "NUT" ? [{ label: "nut-free", count: 1 }] : [];
    return reading("COMING", m[1] ? Number(m[1]) : 0, { dietary: diet });
  }
  return reading("UNCLEAR", null, { confidence: 0.3 });
}

export const scriptedReader: ReaderApi = {
  readReply: async (i, d) => {
    const r = scripted(i.replyText);
    d?.onCall?.({ model: "fake-model", ok: true, promptTokens: 10, outputTokens: 5, latencyMs: 1 });
    return r;
  },
  readWithRules: realReader.readWithRules,
  stripQuotedText: realReader.stripQuotedText,
  detectAutoReply: realReader.detectAutoReply,
};

export const realRulesReader: ReaderApi = {
  readReply: (i, d) => realReader.readReply(i, { ...d, apiKey: undefined }),
  readWithRules: realReader.readWithRules,
  stripQuotedText: realReader.stripQuotedText,
  detectAutoReply: realReader.detectAutoReply,
};

// ---- the harness

export interface HarnessOptions {
  env?: Partial<AppEnv>;
  reader?: ReaderApi;
  engine?: Partial<EngineApi>;
  storeOverride?: (s: Store) => Store;
  tickAfterIngest?: boolean;
}

export interface Harness {
  db: Db;
  store: Store;
  svc: Service;
  clock: Clock;
  transport: FakeTransport;
  inbox: FakeInbox;
  env: AppEnv;
  deps: ServiceDeps;
  /** Build a service over the same database/clock with different pieces (second instance, injected faults). */
  another(o?: Partial<ServiceDeps>): Service;
  submit(o?: SubmitOpts): Promise<SubmitResult>;
  submitOk(o?: SubmitOpts): Promise<{ runId: string; guestCount: number; firstEmailsSent: number }>;
  replyAddress(runId: string, idx: number): Promise<string>;
  mail(runId: string, guestIdx: number, text: string, extra?: Partial<InboundMail>): Promise<InboundMail>;
  messages(runId: string): Promise<{ kind: string; status: string; to: string; guestId: string | null; seq: number; direction: string }[]>;
  finalLines(runId: string): Promise<ReturnType<typeof parseFinalEmail>>;
  close(): Promise<void>;
}

export interface SubmitOpts {
  guests?: GuestInput[];
  event?: EventInput;
  clockSpeed?: number;
  mailMode?: "live" | "sandbox";
  clientKey?: string;
  bytes?: Uint8Array;
}

/** Real-looking (non-sandbox) guest addresses, so live mode really goes through the transport. */
export function liveGuests(n: number, o: { vip?: number[] } = {}): GuestInput[] {
  return Array.from({ length: n }, (_, i) => {
    const num = String(i + 1).padStart(3, "0");
    return { guest_id: `G${num}`, name: `Guest ${num}`, email: `guest${num}@acme-corp.in`, vip: o.vip?.includes(i + 1) ? "Yes" : "No" };
  });
}

export const LIVE_EVENT: EventInput = { host_email: "host@acme-corp.in", venue_capacity: 20, reminder_gap_minutes: 15, rsvp_window_minutes: 45 };

export async function makeHarness(opts: HarnessOptions = {}): Promise<Harness> {
  const db = await createMigratedPglite();
  const baseStore = createStore(db);
  const store = opts.storeOverride ? opts.storeOverride(baseStore) : baseStore;
  const clock = new Clock();
  const transport = new FakeTransport();
  const inbox = new FakeInbox();
  const env: AppEnv = { ...getEnv({}), smtpUser: SMTP_USER, smtpPassword: "app-password", imapUser: SMTP_USER, imapPassword: "app-password", mailMode: "live", liveMailDailyCap: 350, ...opts.env };
  const deps: ServiceDeps = {
    getStore: async () => store,
    engine: { ...engine, ...opts.engine },
    reader: opts.reader ?? scriptedReader,
    transport,
    inbox,
    now: clock.now,
    env: () => env,
    lazyThrottleMs: 0,
    imapMinIntervalMs: 0,
    tickAfterIngest: opts.tickAfterIngest ?? false,
  };
  const svc = createService(deps);

  const h: Harness = {
    db, store, svc, clock, transport, inbox, env, deps,
    another: (o = {}) => createService({ ...deps, ...o }),
    async submit(o = {}) {
      const bytes = o.bytes ?? (await buildRosterXlsx({ guests: o.guests ?? liveGuests(3), event: { ...LIVE_EVENT, ...o.event } }));
      return svc.submitRoster({ bytes, source: "api", ...(o.clockSpeed ? { clockSpeed: o.clockSpeed } : {}), ...(o.mailMode ? { mailMode: o.mailMode } : {}), ...(o.clientKey ? { clientKey: o.clientKey } : {}) });
    },
    async submitOk(o = {}) {
      const r = await h.submit(o);
      if (!r.ok) throw new Error(`submit failed: ${r.status} ${r.message}`);
      return r;
    },
    async replyAddress(runId, idx) {
      const run = await store.getRun(runId);
      return engine.makeReplyAddress(SMTP_USER, run?.shortCode ?? "", idx);
    },
    async mail(runId, guestIdx, text, extra = {}) {
      const guests = await store.getGuests(runId);
      const g = guests.find((x) => x.idx === guestIdx);
      if (!g) throw new Error(`no guest idx ${guestIdx}`);
      return inbox.add({ from: g.email, to: [await h.replyAddress(runId, guestIdx)], text, receivedAt: clock.now(), ...extra });
    },
    async messages(runId) {
      const r = await db.query<{ kind: string; status: string; to_addr: string; guest_id: string | null; seq: number; direction: string }>(
        "select kind, status, to_addr, guest_id, seq, direction from messages where run_id = $1 order by created_at, id", [runId],
      );
      return r.map((x) => ({ kind: x.kind, status: x.status, to: x.to_addr, guestId: x.guest_id, seq: x.seq, direction: x.direction }));
    },
    async finalLines(runId) {
      const f = await svc.getFinal(runId, { tick: false });
      return f && f.closed ? parseFinalEmail(f.final.finalEmail.body) : null;
    },
    async close() { await db.close(); },
  };
  return h;
}

export const count = <T,>(list: T[], pred: (x: T) => boolean): number => list.filter(pred).length;
