/**
 * What the service needs from the outside, as injectable pieces, and the default wiring to the real modules.
 * Tests build a ServiceDeps from fakes; the app uses `defaultDeps()`.
 */
import * as engineModule from "../engine/api";
import * as readerModule from "../ai/port";
import type { ReplyReaderDeps } from "../ai/port";
import { getEnv, type AppEnv } from "../env";
import { getDb } from "../db";
import { createStore, type Store } from "../db/store";
import type { Db } from "../db/port";
import { createImapInbox } from "../mail/imap";
import { createSmtpTransport } from "../mail/smtp";
import type { Inbox, MailTransport } from "../mail/types";

export type EngineApi = Pick<
  typeof engineModule,
  | "parseAndValidateRoster" | "foldGuest" | "planDue" | "computeOutcome" | "computeFinal"
  | "renderGuestEmail" | "renderRosterProblemEmail" | "makeReplyAddress" | "parseReplyToken"
>;

export type ReaderApi = Pick<typeof readerModule, "readReply" | "readWithRules" | "stripQuotedText" | "detectAutoReply">;

export interface ServiceDeps {
  /** The store (all SQL). Resolved lazily so a missing database becomes a clear 503, not an import-time crash. */
  getStore: () => Promise<Store>;
  engine: EngineApi;
  reader: ReaderApi;
  transport: MailTransport;
  inbox: Inbox;
  /** Epoch milliseconds. Tests pass a controllable clock. */
  now: () => number;
  env: () => AppEnv;
  /** Minimum gap between two lazy ticks of the same run in one process. */
  lazyThrottleMs?: number;
  /** Minimum gap between two mailbox polls (across instances) for lazy ticks. */
  imapMinIntervalMs?: number;
  /** Extra options for the reader (tests inject `fetch` here to fake the model). */
  readerDeps?: Partial<ReplyReaderDeps>;
  /** Run a lazy tick right after a reply is ingested through the API (default true). */
  tickAfterIngest?: boolean;
}

const stores = new WeakMap<Db, Store>();
export async function defaultGetStore(): Promise<Store> {
  const db = await getDb();
  let s = stores.get(db);
  if (!s) {
    s = createStore(db);
    stores.set(db, s);
  }
  return s;
}

export function defaultDeps(): ServiceDeps {
  const env = getEnv();
  return {
    getStore: defaultGetStore,
    engine: engineModule,
    reader: readerModule,
    transport: createSmtpTransport(env),
    inbox: createImapInbox(env),
    now: () => Date.now(),
    env: () => getEnv(),
  };
}
