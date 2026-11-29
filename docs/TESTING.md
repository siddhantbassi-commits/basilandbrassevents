# Testing

The product makes one promise: the same inputs give the same headcount, and nothing is emailed that the brief forbids. The tests are arranged to attack that promise from several directions. Counts are filled in by the lead from the last run of `npm run check`.

**Verified (last full run, 29 November 2026):** 917 automated unit, property and integration tests across 40 files (engine, reply reader, data and mail layer, API, UI helpers) · typecheck and production build clean · 36 browser tests plus a control audit that clicks every button and link on all 12 pages and a live event page (desktop and phone width) · a marker-style script of 137 cases (valid scenarios and 97 invalid or edge inputs) against the live site · a real end-to-end run with live email through Gmail · Gemini reply reader scored on 251 labelled replies: 99.6% intent accuracy, every seat count and dietary reading right, zero false "yes" (this set was also used to tune the prompt, so treat it as an upper bound; on 54 replies held out beforehand it was 96.3%).

## Commands

```bash
npm run check                                   # typecheck, then the whole vitest suite (this is what CI runs, plus build)
npm test                                        # vitest run
npx vitest run tests/engine                     # one folder
npx vitest run tests/engine/properties.test.ts  # one file
npm run test:watch

# against a running app (local or deployed); BASE_URL is an environment variable
npx tsx scripts/grader-sim.ts                                   # http://localhost:3000
BASE_URL=https://basilandbrassevents.vercel.app npx tsx scripts/grader-sim.ts
npx tsx scripts/grader-sim.ts --only exceptions --concurrency 8 --verbose
npx tsx scripts/grader-sim.ts --only valid --speed 60 --filter V05

# real model, real network (needs GEMINI_API_KEY in .env.local)
npx tsx --env-file=.env.local scripts/golden-live.ts [--limit=40] [--no-write]

# real mail round trip on production through the project mailbox (about six minutes)
npx tsx --env-file=.env.local scripts/live-e2e.ts [BASE_URL]

node scripts/secret-scan.mjs        # what CI runs before the build
npx tsx scripts/schema-check.ts     # applies the migrations to a scratch database and checks the do-not-contact trigger
```

## The layers

| Layer | Where | What it proves |
|---|---|---|
| **Unit** | `tests/engine/*.test.ts`, `tests/mail`, `tests/ai/rules.test.ts`, `tests/ai/strip.test.ts`, `tests/ai/autoreply.test.ts`, `tests/ai/prompt.test.ts`, `tests/api/*` | Roster parser and validator (good files, hostile files, every problem reported in one pass), reply-token parsing, planner timing, fold of a guest's history, allocator worked examples, exact email text, mail guards, HTTP route behaviour. |
| **Property** | `tests/engine/properties.test.ts`, generators in `tests/engine/arbitraries.ts` (fast-check) | On random rosters and random reply histories: seats never exceed capacity; a party is seated only if it fits whole; VIPs are never behind a non-VIP who would not have fit; never more than two reminders or one clarification; nothing is planned after close or to a decliner; planning twice gives the same plan; the Final headcount text is identical whatever order guests are supplied in. A coverage test checks that the generators really reach waitlists, silent VIPs, overrides, opt-outs and ties, so the properties are not vacuous. |
| **Oracle** | `tests/oracle.ts`, used by `properties.test.ts` | A second, deliberately simple implementation of the seating and counting rules, written differently. The engine must agree with it on every random case: each guest's status, seats, waitlist position, the total, the dietary counts and the exact email. |
| **Service and database** | `tests/service/*.test.ts`, `tests/db/db.test.ts` (in-memory PGlite with the real migrations) | The whole lifecycle with the real engine, a scripted reader and fake SMTP and IMAP: upload, reminders, replies, clarification, close. Exactly-once sending under concurrent ticks and crashes. The database refuses what the brief forbids even if the code asks for it (a third reminder, a second clarification, mail to a decliner, mail to anyone who is not the host or a guest). History tables are append-only even for raw SQL. Sandbox rules, daily cap, kill switch, late replies, duplicates, unmatched mail, bounces, demo clock. |
| **Break-it** | `tests/engine/plan.test.ts`, `fold.test.ts`, `tests/ai/reader.test.ts`, `tests/engine/emails.test.ts`, `tests/grader/builders.test.ts` | Tests that pin each rule tightly enough that deliberately breaking the rule (for example allowing a third reminder or dropping the VIP sort) must turn a test red. Run this check by hand before a release: change the rule, confirm a failure, revert. It is a manual discipline, not an automated mutation run. |
| **Golden set** | `tests/golden/replies.json` (hand-labelled guest replies: clear ones, Hinglish, hedges, sarcasm, injection attempts, auto-replies), `tests/golden/score.ts`, `tests/ai/golden.test.ts` | Offline: the rules reader must read the "clear" tier correctly and must never read a "hard" item as a false yes. Live: `scripts/golden-live.ts` runs the whole set through the real reader and real Gemini and writes `tests/golden/live-results.json` (accuracy per intent, exact-seat and dietary accuracy, false-yes count, tokens, which model answered). Results are recorded in that file with the prompt version they belong to. See the verified line above; the raw results are in `tests/golden/live-results.json`. |
| **Grader simulator** | `scripts/grader-sim.ts` with `scripts/lib/*`; unit-tested by `tests/grader/*` | Behaves like an automated marker against a running URL: health, scripted scenarios with hand-written expected numbers (minute-scale windows under the demo clock, real waiting, the exact final email parsed and compared), and a table of invalid and edge inputs. Prints a PASS/FAIL table and exits non-zero on any failure. `tests/grader/sim-run.test.ts` runs it in-process. |
| **Chaos** | `tests/service/exactly-once.test.ts`, `edges.test.ts`, `model.test.ts`, `fakes.test.ts` | Gemini down or returning junk (rules fallback, doubtful means a clarifying email); SMTP failing (retry with backoff, permanent 5xx not retried, never marked sent falsely); IMAP down; two ticks at once; a worker that dies holding the lease; a crash between queueing and sending; a crash mid-close. |
| **Load** | `tests/service/load.test.ts` | Fifteen events of 120 guests each at once: every invitation recorded once, every run closes with exactly one Final headcount. |
| **Live end to end** | `scripts/live-e2e.ts` | A real run on the deployed app with real Gmail: guests and host are plus-addresses of the project mailbox, replies are real emails to each guest's reply token address. Run by hand; it is not part of CI because it needs the mailbox credentials and takes minutes. |
| **UI** | `tests/ui/*` (and any end-to-end files added with the pages) | Page and component behaviour. The control audit (every button, link and toggle does something) is listed in `docs/SUBMISSION-CHECKLIST.md`. |

## What CI does

`.github/workflows/ci.yml`, on every push to `main` and every pull request: `npm ci`, `npx tsc --noEmit`, `npx vitest run`, `node scripts/secret-scan.mjs`, `npx next build`. The worker workflow (`tick.yml`) is separate and only calls the deployed app.

## Reading a failure

- Engine invariants throw under vitest (`NODE_ENV=test` or `VITEST`) and degrade gracefully in production, so a seating bug is loud in tests and never crashes a live event.
- A property failure prints the shrunk counter-example from fast-check. Copy it into a worked example in `tests/engine/outcome.test.ts` before fixing.
- The simulator never hides an unfinished feature: a missing endpoint is a FAIL line, not a skip.
