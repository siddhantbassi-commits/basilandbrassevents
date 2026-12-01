# Architecture

Basil & Brass Events is an RSVP and headcount desk. The one idea it rests on: **Gemini reads, code decides.** A language model turns a guest's words into structured facts. A deterministic TypeScript engine owns every decision that costs money: who is emailed and when, who gets a seat, who is waitlisted and what the final count is. The database repeats the rules that matter most, so a bug in code cannot break them.

(The package and some file names still say `curtain-call`, the working name. The public name is Basil & Brass Events.)

```
 Host ── .xlsx ──► Intake ──► Validate ──► Run created (frozen roster + settings)
                      │           └ errors: 422, host told, nobody else emailed
                      ▼
               first emails ──► Mail layer ──► SMTP (Gmail)      sandbox: stored only
                                    ▲
 Guest reply ──► IMAP poll (each tick)  or  POST /api/events/:id/replies
        │
        ▼
 Reply reader:  strip quotes → rules reading → Gemini (JSON) → cross-check   (disagree = unclear)
        │
        ▼
 ENGINE (pure functions, no I/O, no clock reads)
   fold history → guest state → planDue (reminders, clarifications, close) → allocate → final email
        │
        ├─► messages queue ─► recipient guard ─► sender            (database triggers repeat the guards)
        └─► append-only audit ─► Stage / Mail Room / API
```

## 1. Layers

| Layer | Files | Responsibility | Never does |
|---|---|---|---|
| **Types and contracts** | `src/lib/types.ts`, `docs/CONTRACTS.md`, `src/lib/dietary.ts`, `src/lib/addresses.ts` | The shared vocabulary and the interpretations A1 to A15 | |
| **Engine** | `src/lib/engine/*` (`roster`, `fold`, `plan`, `allocate`, `outcome`, `emails`, `token`, `util`) | Parse and validate the roster; fold a guest's history into a state; plan what is due; seat parties; build the Final headcount and escalation emails; render guest emails; make and read reply tokens | I/O, reading the clock, randomness |
| **AI** | `src/lib/ai/*` (`reader`, `gemini`, `prompt`, `rules`, `strip`, `autoreply`, `untrusted`) | `readReply`: reply text in, a `Reading` out. Never throws, never returns junk | Decide anything |
| **Data** | `src/lib/db/*`, `supabase/migrations/*.sql` | Postgres (Supabase) or in-memory PGlite behind one port; every SQL statement lives in `store.ts` | |
| **Mail** | `src/lib/mail/*` | SMTP send, IMAP read, inbound parsing, the recipient guard and sandbox rule in `sender.ts` | Send to anyone but the host or a guest of the run |
| **Service** | `src/lib/app/service.ts` | The one place the layers meet: submit a roster, tick, ingest a reply, close, read views. Everything is injected (`deps.ts`), so tests run it with fakes | |
| **API** | `src/app/api/**`, `src/lib/api/*` | Thin HTTP wrappers, intake tolerance, OpenAPI | Contain logic |
| **UI** | `src/app/*`, `src/components/*` | Pages and the Stage. Reads the same JSON the API serves | Compute headcounts differently from the engine (the what-if uses the engine's own `allocate`) |

## 2. Data model

Migrations: `20261129000100_schema.sql` (foundation), `20261129000200_service_support.sql` (additions) `20261130000100_checkin.sql` (event-night check-in) and `20261201000100_event_details.sql` (optional when and where columns on `runs`). Row level security is enabled on every table with no policy, and all privileges are revoked from `anon` and `authenticated`: the public Supabase API can read and write nothing. Only the server, holding `DATABASE_URL`, touches data.

| Table | Holds | What it guards |
|---|---|---|
| `runs` | One upload of one roster: event settings, `started_at`, `closes_at`, `phase` (OPEN, CLOSING, CLOSED, CANCELLED), `mail_mode`, `clock_speed`, the frozen `outcome`, the run lease | Positive capacity, gap and window; `closes_at > started_at`; clock speed 1 to 600; a unique six-character `short_code` for reply addresses. The same event id may be uploaded many times, each its own run (A12). Optional when-and-where columns (migration `20261201000100_event_details.sql`, all nullable): `event_start` (a date-only event stores midnight IST), `event_date_only`, `event_duration_minutes`, `venue_name`, `venue_address`, `dress_code`, `event_notes`. CHECKs repeat the rules in the database: duration 15 to 1440 minutes, one-line values with length caps (120, 240, 80 and 500 characters) and no control characters, so a multi-line value (a header or calendar injection vector) can never be stored. A run uploaded without these columns has every one null and behaves exactly as before |
| `guests` | The roster rows of a run, `do_not_contact`, `bounced_at`, and (migration `20261130000100_checkin.sql`) `arrived` and `arrived_at` for event-night check-in | Unique `(run, guest_id)` and `(run, idx)`; `arrived >= 0`; trigger `guard_arrived`: `arrived` changes only once the run is CLOSED, only for a guest ATTENDING in the frozen `runs.outcome`, never above that party's seats. Check-in writes no message and cannot change seating or the Final headcount |
| `messages` | Every email in and out: kind, seq, addresses, subject, body, status, provider id, attempts, claim and processed markers, `late` | CHECKs: reminder seq is 1 or 2, clarification seq is 1. A unique index on `(run, guest, kind, seq)` for outbound mail, so a duplicate tick cannot send twice. A unique index on provider message id for inbound mail, so a redelivered reply is stored once. Trigger `guard_no_contact`: no outbound mail to a decliner. Trigger `guard_recipient`: no outbound mail to anyone who is not the run's host or one of its guests. `run_id` is nullable so unmatched inbound mail and roster-problem notices have a home |
| `readings` | What each reply was understood as: intent, extra seats, dietary, confidence, source (`gemini`, `rules`, `api`), model | Append-only (trigger); intent and confidence ranges checked |
| `host_overrides` | The host's call on a silent VIP: seats and a reason of at least three characters | Append-only; refused after the run is no longer open (enforced in the store) |
| `audit` | Every decision with an actor and a reason | Append-only for raw SQL as well |
| `ai_calls` | Model, prompt version, tokens, latency, success | Cost and reliability record |
| `kv` | The IMAP cursor and small named locks | |
| `rate_limits` | Hashed client key and time bucket counters | |

Statuses printed in the Final headcount (`ATTENDING`, `DECLINED`, `WAITLISTED`, `NO_REPLY`) are not stored per guest. They are derived from the history by the engine and frozen into `runs.outcome` at close.

## 3. The tick, the lease and exactly-once

Vercel functions do not run by themselves, and a reminder gap can be one minute. Three triggers call the same code, and any one of them is enough:

1. **Supabase `pg_cron`**: a job named `curtain-call-tick` calls `POST /api/worker/tick` every minute through `pg_net` with the shared secret. Created by `scripts/schedule-tick.mjs`.
2. **GitHub Actions** `tick.yml`: every five minutes, the same call. GitHub's scheduler is best effort, so this is a safety net, not the main clock.
3. **Lazy tick**: any read of a run (`GET /api/events/:id`, `/final`, the list) first processes what is due, bounded to about six seconds (hard limit eight) and throttled to one per second per run per process. Polling a status URL therefore drives a run to completion even if both schedulers are down. A failing tick never fails a read; the failure is written to the audit log.

What one tick does for one run (`processRun` in `service.ts`):

1. Claim the **run lease** (90 seconds, renewable, stored on `runs`). If another worker holds it, skip.
2. While OPEN, read stored inbound mail that is not yet processed (`readPendingInbound`).
3. Send anything already queued (a retry, a deferred message, the remains of a crashed tick). Each message is claimed individually (60 seconds) before it is sent.
4. Fold every guest's history at the run's virtual now, `planDue`, queue what is due, send it.
5. At or after `closes_at`: wait up to one real minute for replies that arrived inside the window to be read, then `beginClosing` freezes the outcome into `runs.outcome` and moves the run to CLOSING. In CLOSING, queue the escalations, the Final headcount and the guest notices from the frozen outcome, send them, and mark the run CLOSED.
6. Release the lease.

Exactly-once comes from layers that each hold alone: the lease keeps two workers off a run; the per-message claim keeps two senders off a message; the unique index on outbound `(run, guest, kind, seq)` makes a duplicate insert a no-op; inbound mail is unique per provider id and processed once. A crash is safe because the queue is durable: the next tick finds the queued message and sends it once, and a crash mid-close resumes from the stored outcome (tests: `tests/service/exactly-once.test.ts`).

The IMAP mailbox is polled at the start of a tick under its own named lock held for a minimum interval (10 seconds for the worker, 15 for lazy ticks), so many page views never open many mailbox connections. The cursor (`uidValidity`, `lastUid`) is stored in `kv`, and a message is marked read in the mailbox only after it is stored.

## 4. Mail

- **Send**: SMTP over Gmail with an app password (`SMTP_USER`, `SMTP_APP_PASSWORD`). An app password does not expire the way an OAuth token set up in test mode can. `Reply-To` is a plus-address, and every guest email carries a `List-Unsubscribe` header and says how to opt out by replying.
- **Reply tokens**: `makeReplyAddress(SMTP_USER, shortCode, guestIdx)` gives `name+k<code>-<idx>@gmail.com`. The same token is written as `ref k<code>-<idx>` in each email footer. `parseReplyToken` finds it in an address, a subject or quoted text, and never matches ordinary words.
- **Receive and match**, in order: the reply token in `To`, `Delivered-To` or the subject; then `In-Reply-To` against stored provider message ids; then the sender address within open runs (never guessed if the same address is in two open runs); otherwise the message lands in the unmatched tray and changes nothing.
- **Auto-replies and bounces**: an out-of-office is stored as `ignored` and is not a reply, so the guest still gets reminders (A11). A bounce sets `bounced_at`, stops that guest's reminders and is flagged to the host in the app.
- **Sandbox**: mail to reserved domains, mail in a run created with `mail_mode=sandbox`, and everything when `MAIL_MODE=sandbox` is stored with status `sandboxed` and never reaches SMTP. The template's own `host@example.com` therefore still produces a visible, correct Final headcount.
- **Live rails**, in order inside `sender.ts`: the hard recipient guard; the sandbox rule; the kill switch; the daily cap (`LIVE_MAIL_DAILY_CAP`, default 350, an atomic counter shared across instances); then the transport. A message over the cap or under the kill switch stays `queued`, uncounted, and is retried. The host's mail is sent ahead of guest mail so the Final headcount is not starved by a queue.
- **Failures**: a transient SMTP error is retried with backoff and stops at an attempt limit; a permanent 5xx (except bad credentials) is not retried; missing credentials fail visibly (`failed` with an explanation, `/api/health` reports `smtp: false`) and recover when configured.

## 5. The AI boundary

**Gemini may**: read one guest reply and return JSON with an intent (`COMING`, `DECLINING`, `UNCLEAR`, `OPT_OUT`, `AUTO_REPLY`), extra seats, a dietary list, a confidence and a one-sentence rationale. It may also be used for the Ask page's read-only questions where that page exists.

**Gemini may not**: assign a seat, schedule or send an email, change a status, see anything but the one reply it is reading (no other guest, no host data), or have its output used as anything but data.

How a reply is read (`src/lib/ai/reader.ts`):

1. Quoted history is stripped, and the text is cut to a maximum length.
2. The **rules reader** always runs (`rules.ts`, a deterministic lexicon that understands English, Hinglish and Hindi in Latin script). Opt-outs, auto-replies and empty text are settled by the rules alone and the model is not asked, so a guest asking to be left alone is always honoured.
3. The reply is wrapped as delimited untrusted data with a fresh random delimiter, and the prompt says nothing inside it is an instruction. A pattern scan flags obvious attempts ("ignore your rules", "count me for 50"); a flagged reply can never be read as a yes.
4. The model is called over plain REST with a JSON response schema. The chain is `gemini-3.6-flash`, then `gemini-3.5-flash-lite`, then `gemini-flash-latest` (or the single model pinned by `GEMINI_MODEL`), under a 25-second total budget. Output budgets are sized for thinking plus answer, and a cut-off answer is retried with more room.
5. The answer is parsed strictly (zod), then clamped: more than six extra seats, or a missing or non-integer count, becomes "ambiguous"; dietary labels are mapped onto the fixed taxonomy in `src/lib/dietary.ts`.
6. **Cross-check**: a model "yes" is vetoed when the rules see a hedge, sarcasm, injection, a decline, a mixed message or a misdirected reply; a decline is vetoed when the rules see a yes or a hedge; confidence below 0.6 is unclear; seat counts that the two readers disagree on become ambiguous. **Disagreement means unclear**, which costs one clarifying email, never a wrong seat.
7. **Fallback**: no key, timeout, network error, rate limit, auth or billing problem, blocked, empty or truncated output: the rules reading is returned with `source: "rules"` and the reason in the rationale. Output that is valid JSON but the wrong structure is treated as unclear. `readReply` never throws.

**Prompt versioning**: `PROMPT_VERSION` in `src/lib/ai/prompt.ts` is bumped whenever wording, examples or the response schema change. It is recorded on every row of `ai_calls` and in `tests/golden/live-results.json`, so a golden result can always be tied to the prompt that produced it.

The engine then treats a reading as data: `COMING` with confidence of at least 0.6 and unambiguous extras becomes a seat request; anything unclear gets one clarification and, if still unclear, counts as not attending (A3, A14, A15).

## 6. Time and the demo clock

Time is epoch milliseconds in code and `timestamptz` in the database, converted at the edge. The engine never reads a clock: every function takes `now`.

A run has `started_at` (t0, the first emails), `closes_at = t0 + window`, and reminder k is due at `t0 + k * gap` (A7). Times shown to guests are formatted in IST and floored to the minute, so a guest is never told a later close time than the real one.

The **demo clock** (`clock_speed`, 1 to 600, sandbox runs only) makes a run pass faster: the service computes `virtual now = started_at + (real now − started_at) × speed` and hands that to the engine. It is refused unless every address in the roster, host included, is on a reserved test domain, so it can never shorten a real event. `secondsRemaining` in the API is always real seconds.

## 7. Guarantees, and where each is enforced

| Guarantee | Engine | Database or mail layer |
|---|---|---|
| At most two reminders, each at its slot, only to guests with no reply | `planDue`, `latestReminderSlot` | CHECK `seq between 1 and 2` for REMINDER; unique `(run, guest, kind, seq)` |
| At most one clarifying email | `planDue`, `foldGuest` | CHECK `seq = 1` for CLARIFY; same unique index |
| No email to a decliner or opt-out | `planDue` skips `doNotContact` | Trigger `guard_no_contact`; a queued message for a guest who has since opted out is cancelled |
| Never mail the caterer or any stranger | no caterer address exists anywhere | `assertRecipientAllowed` throws before the transport; trigger `guard_recipient` |
| One Final headcount, one initial email | planner emits INITIAL once | unique outbound index; CLOSING and CLOSED are one-way transitions |
| Seats never exceed capacity | `allocate` seats a party only if it fits whole; `capacityGuard` throws in tests, degrades in production | Capacity is checked as positive; seat totals are derived, so this one is held by the engine and the oracle test, not by a constraint |
| History cannot be rewritten | | Append-only triggers on `audit`, `readings`, `host_overrides` |
| Same inputs, same Final headcount | pure functions, deterministic sort with roster index as final tie-break | The outcome is stored once at close and re-read, never recomputed after close (A9) |
| Subject starts with the event id | `subjectEventId` used by every renderer | Not a database rule |
| Bad file sends nothing to guests | `parseAndValidateRoster` returns all problems; the service creates no run | Nothing to enforce: no run, no guest rows |
| Public API cannot read data | | RLS with no policy; privileges revoked from `anon` and `authenticated` |

## 8. Failure modes and what degrades

| Failure | What happens | What the host sees |
|---|---|---|
| Gemini down, slow, over quota, or junk | Rules reader answers; doubtful replies become a clarifying email | The reading shows `source: rules` and why; `ai_calls` logs the failure |
| SMTP rejects or credentials missing | Message stays `queued` or `failed` with an explanation, retried with backoff; never marked sent | Mail Room shows the status; `/api/health` has `mail.smtp: false` |
| Daily cap or kill switch | Live messages stay queued | Mail Room; sandbox mail unaffected |
| IMAP down | Replies posted through the API still work; the poll is retried | Audit entry `IMAP_POLL_FAILED` |
| Database unreachable | Reads and writes refuse with a clear 503; no fallback to a database that forgets | `/api/health` has `db: false` |
| No `DATABASE_URL` on Vercel | Same as above; the in-memory database is impossible on Vercel | Same |
| Two ticks at once, or a tick killed mid-send | Lease, claims and unique keys: nothing sent twice; the next tick resumes | Nothing |
| `pg_cron` or GitHub late or down | The lazy tick covers it as long as someone reads the run | At worst, the Final headcount waits for the next read or tick |
| A reply after the window | Stored, shown, marked late, never counted (A9) | The reply appears in the Mail Room as late |
| A flood from one guest | The 26th and later replies from one guest are ignored; uploads are limited to 200 per hour and replies to 120 per minute per hashed client address | HTTP 429 with `Retry-After` |

## 8a. Beyond the brief: the Needs-you inbox and the client view

Both are read-only. They send no email and cannot change seating, the limits or the Final headcount.

- **Needs you** (`/needs-you`, `GET /api/attention`). `src/lib/attention/rules.ts` is a pure function from data the service already holds (a `RunView` per recent run, the outbound messages still queued or failed, the unmatched tray) to a ranked list of items with stable ids. `src/lib/attention/gather.ts` collects that data under an 8 second budget (a slow database gives a partial list, flagged, never a hang; one bad run is skipped). `service.getAttention` wires it to the store (`listOutboundTrouble` reads messages without their bodies). `useAttentionCount()` lets the navigation show a live count.
- **Client view** (`/view/<token>`, `GET /api/view/:token`, `POST /api/events/:id/share`). A stateless HMAC token (`src/lib/share/token.ts`, label `view:v1`, run id only, same secret as the RSVP link) means nothing is stored and nothing can be enumerated; every invalid token is the same 404. `src/lib/share/redact.ts` builds the `ShareView` by copying an allow-list, so a field added to `RunView` later cannot leak. The page draws a lightweight read-only room from the Stage's pure geometry and seating helpers, polls every 5 seconds, and shows no host navigation.

## 8b. Beyond the brief: guest link, event details, check-in, allergies, branded emails

None of these adds a rule to the brief, and none can send mail the brief forbids. The first two feed the same pipeline as everything else; the last three read or count.

**The guest RSVP link** (`/rsvp/<token>`, `GET` and `POST /api/rsvp/:token`, code in `src/lib/rsvp/*`).
- *Token.* Stateless: `base64url("<runId>.<guestId>")` plus `.` plus the first 22 characters of `base64url(HMAC-SHA256(secret, "<runId>.<guestId>"))`. Nothing is stored, so nothing can be enumerated. The secret is `RSVP_SECRET`, else a derivation of `CRON_SECRET` (SHA-256 of `rsvp:v1:` plus it); with neither, the feature is off. Compared in constant time. Malformed, oversize, tampered or wrongly signed tokens, and tokens for runs or guests that do not exist, all get the same plain 404, so nothing about runs is revealed.
- *In the emails.* The invitation, both reminders and the clarifying email carry one quiet line, "Prefer a form? Answer in under a minute", with the guest's personal link, only when `APP_URL` and a secret are both configured. Confirmation, waitlist, final and escalation emails never carry it.
- *The page.* Shows one guest's own state and nothing about anyone else: their name, the event, the closing time, their current answer (the newest stored reply that has a reading, from any route) and, when the event has them, the when-and-where block with a calendar download. After the window, or for a cancelled event, it says so and the form is gone.
- *The answer.* The form (yes, no, or "Not sure yet", extra guests 0 to 6, dietary options, one short note, a "stop" choice) is validated strictly (zod, unknown fields refused). `readingFromForm` turns it into a structured `Reading` with confidence 1 and source `api`: yes becomes COMING, no DECLINING, "Not sure yet" UNCLEAR, "stop" OPT_OUT. It is stored as an inbound message and handed to the service's own `processInbound`, the same place a reply the model has read goes. So every rule holds for a form answer for the same reason it holds for an email answer: the state machine, at most two reminders, one clarification ("Not sure yet" triggers it), nobody emailed after declining, one Final headcount, never the caterer. An answer after the close is stored as late and never counted (A9). Limits: 20 answers a minute per token and 60 per connection, and at most 25 stored replies per guest.

**Event details and the calendar invite** (`src/lib/engine/event-details.ts`, `ics.ts`; `src/lib/app/invite.ts`).
- The Event sheet may carry optional columns `event_date_time` (aliases `event_date`, `date_time`, `starts_at`), `duration_minutes`, `venue_name`, `venue_address`, `dress_code`, `notes`. A bad value is only ever a warning (`BAD_OPTIONAL_FIELD`) and the field is ignored: it can never stop a valid roster. Times are India time unless the host wrote an explicit offset; a date with no time is an all-day entry; a missing duration is treated as 180 minutes. Template: `public/BasilBrass_Input_Template_with_details.xlsx`.
- Guest emails show a "When and where" card. A `.ics` file (RFC 5545, CRLF, folded lines, escaped text, `Asia/Kolkata` time zone, a stable UID from the run's short code and the guest id, no organizer and no attendee, so the host's address is never in the file) is attached to the **CONFIRMED** email only, and only for an event that has a date. The Mail Room shows an `[attachment: invite.ics]` line on that stored message. The same file is served to the guest at `GET /api/rsvp/:token/calendar` (404 for a bad token, a cancelled event or an event with no date).

**Event-night check-in** (the Check-in tab, `POST /api/events/:id/checkin`, `service.checkIn`; migration `20261130000100_checkin.sql`).
- Counts people through the door: `guests.arrived` (0 up to the seats the party holds) and `arrived_at`. It changes nothing about seating, the Final headcount or any email and writes no row in `messages`.
- Enforced twice. The service refuses it until the run is CLOSED (409), for a guest who is not attending (409) and for a count above the party's seats (422). Trigger `guard_arrived` repeats it in the database: `arrived` can change only once `runs.phase` is CLOSED, only for a guest whose frozen status in `runs.outcome` is ATTENDING, and never above that party's seats; `arrived >= 0` is a CHECK.
- The body takes `guest_id` and either `arrived` (a whole number) or `present` (true means the whole party, false means nobody). The Stage shows an arrived guest with a brass glow and a check; the tab has an "All here" button per party.

**Allergy flagging** (`src/lib/allergy.ts`). A preference and an allergy are not the same thing to a kitchen. The module picks the allergy readings (`nut allergy`, `shellfish allergy`, and free-text "other" notes that mention allergy, anaphylaxis, EpiPen or coeliac) out of seated parties so the caterer brief can single them out, with the party and the words to print. It is pure and never changes a count or a status.

**Branded HTML guest emails** (`src/lib/engine/emails.ts`). The HTML part of every guest email is built from small blocks: a branded header, a status chip (Invitation, Reminder 1 of 2, One quick question, confirmed, waitlisted), numbered question cards, a deadline callout and the when-and-where card. The plain-text body is unchanged and remains what the Mail Room API returns and what the tests compare. HTML escapes every guest-supplied value, uses inline styles only and loads nothing from elsewhere.

**Motion and diagrams.** `src/components/motion/*` holds shared motion helpers (a provider that respects reduced motion, page transitions, reveal, count-up, tabs, skeletons) and `src/components/diagrams/*` holds animated explainer diagrams (the journey of an invitation, the seat rule, the RSVP window, the trust seal) that code-split and mount only when scrolled into view. These are presentation only; nothing in them touches the engine or the data.

## 9. What is deliberately not built

No email to the caterer, ever. No third reminder and no way to override the limits. No second Final headcount email after the first. No accounts, passwords or roles (the public link is protected by rate limits, a live-mail cap and a kill switch instead). No use of guest data beyond the event it belongs to. Gemini never sees more than one reply at a time.
