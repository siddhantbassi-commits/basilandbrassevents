# Testing

The product makes one promise: the same inputs give the same headcount, and nothing is emailed that the brief forbids. The tests are arranged to attack that promise from several directions.

## Counts from the last full run

Taken from `npx vitest run` and `npx tsc --noEmit` on 1 December 2026 (the tree was still changing, so rerun `npm run check` for the exact figure of any later commit).

- **Typecheck:** `npx tsc --noEmit` exits 0.
- **vitest:** 65 test files, **1281 tests, all passing**, in about 40 seconds. By folder under `tests/`:

| Folder | Files | Tests | What |
|---|---|---|---|
| `engine` | 7 | 304 | roster parser, fold, planner, allocator, outcome, emails, reply token, properties and oracle |
| `ai` | 6 | 209 | reply reader, rules reader, quote stripping, auto-reply detection, prompt, golden set (offline) |
| `api` | 9 | 197 | routes, intake, final-email parsing, OpenAPI, client key, secret scan |
| `details` | 6 | 143 | optional event details: parsing, calendar file, emails, host views, route, service |
| `ui` | 13 | 135 | Stage geometry and seating helpers, console helpers, allergy, motion and diagram timelines |
| `service` | 8 | 82 | lifecycle, exactly-once, edges, load, model, fakes |
| `rsvp` | 6 | 66 | guest link: token, form, copy, emails, service, API |
| `attention` | 2 | 45 | Needs-you rules and gathering |
| `db` | 1 | 30 | migrations, store, guards, triggers |
| `grader` | 4 | 30 | the grader simulator's own builders and parsing, and an in-process run |
| `share` | 2 | 22 | client-view token and redaction |
| `mail` | 1 | 18 | recipient guard, sandbox, cap, SMTP composition, inbound parsing |

- **Playwright** (`npm run e2e`, `npm run e2e:live`; not run for this update because other work was in progress on the tree): 10 spec files in `tests/e2e` with 57 test blocks, each run in a desktop and a phone project (`playwright.config.ts`). `a11y.spec.ts` (6), `checkin.spec.ts` (6), `controls.spec.ts` (8), `details.spec.ts` (4), `flow.spec.ts` (3), `motion.spec.ts` (7), `needs-you.spec.ts` (4), `pages.spec.ts` (4), `rsvp.spec.ts` (8), `share.spec.ts` (7). The number in brackets is the count of `test(...)` blocks declared in the file, not a measured pass count.
- **Golden set** (`tests/golden/live-results.json`, prompt version `reply-reader/2026-11-29.6`, run on 29 November 2026): 251 labelled replies, 227 answered by Gemini and 24 by the rules reader. Intent accuracy 99.6 percent, exact seat counts and dietary readings 100 percent of those scored, 0 false "yes". 88 of the 251 are flagged `heldOut` (written after the prompt was fixed): 87 of the 88 read exactly right, 0 false "yes". The set was also used while tuning the prompt, so treat the all-items figure as an upper bound and the held-out figure as the fairer one.
- **Grader simulator:** `scripts/lib/scenarios.ts` holds 29 scenario entries and `scripts/lib/exceptions.ts` 39 table entries (some entries expand to several inputs); it prints its own totals when run. A run against the live site is part of `docs/SUBMISSION-CHECKLIST.md`.

## Commands

```bash
npm run check                                   # typecheck, then the whole vitest suite (this is what CI runs, plus build)
npm test                                        # vitest run
npx vitest run tests/engine                     # one folder
npx vitest run tests/engine/properties.test.ts  # one file
npm run test:watch

# browser tests (Playwright; serves a production build locally on an in-memory database, or targets a live site)
npx next build && npm run e2e
npm run e2e:live                                # E2E_BASE_URL=https://basilandbrassevents.vercel.app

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
| **Guest link, details, share, attention** | `tests/rsvp/*`, `tests/details/*`, `tests/share/*`, `tests/attention/*` | The RSVP token (tampering, other secrets, oversize, the same 404 for everything invalid), the strict form schema, a form answer turning into a reading that enters the same path as an email reply ("Not sure yet" leads to one clarification, a decline stops mail, after-close answers are not counted); optional event details (a bad value is a warning, never an error, dates and time zones, cleanliness of every field), the calendar file (CRLF, folding, escaping, no organizer or attendee, attached to CONFIRMED only); the client view's redaction (the whole serialised object is searched for `@`, reasons and roster ids) and token labels (an RSVP token can never open a view); the Needs-you rules (each kind, each severity threshold, ordering, stable ids). |
| **Check-in** | `tests/db/db.test.ts`, `tests/service/checkin.test.ts`, `tests/api/checkin.test.ts`, `tests/e2e/checkin.spec.ts` | The `guard_arrived` trigger and the service refuse check-in before the close, for a guest who is not attending and above the party's seats; check-in writes no message and changes neither seating nor the Final headcount. |
| **UI** | `tests/ui/*` (Stage geometry and seating helpers, console helpers, allergy flagging, motion and diagram timelines) and the Playwright specs in `tests/e2e/*` | Pure view logic in vitest. In the browser: every page on desktop and phone width with no console errors (`pages.spec.ts`), accessibility with axe (`a11y.spec.ts`), a control audit that clicks every button, link and toggle (`controls.spec.ts`), the full host flow (`flow.spec.ts`), and one spec each for the RSVP link, event details, check-in, client view, Needs-you and motion. |

## What CI does

`.github/workflows/ci.yml`, on every push to `main` and every pull request: `npm ci`, `npx tsc --noEmit`, `npx vitest run`, `node scripts/secret-scan.mjs`, `npx next build`. Playwright is not part of CI. The worker workflow (`tick.yml`) is separate and only calls the deployed app.

## Reading a failure

- Engine invariants throw under vitest (`NODE_ENV=test` or `VITEST`) and degrade gracefully in production, so a seating bug is loud in tests and never crashes a live event.
- A property failure prints the shrunk counter-example from fast-check. Copy it into a worked example in `tests/engine/outcome.test.ts` before fixing.
- The simulator never hides an unfinished feature: a missing endpoint is a FAIL line, not a skip.
