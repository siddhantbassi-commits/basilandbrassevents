# Basil & Brass Events: RSVP and headcount desk

Upload one Excel guest list and the system emails every guest, chases the silent ones (at most twice), reads free-text replies in English, Hinglish and Hindi, seats people against venue capacity with VIPs first, and, when the RSVP window closes, emails the host exactly one `Final headcount` plus an `ESCALATION` for each VIP who never replied. It never contacts the caterer.

**Live:** https://basilandbrassevents.vercel.app (no sign-in anywhere)
**Repository:** https://github.com/siddhantbassi-commits/basilandbrassevents

Built for the MESA School of Business AI mid-term, Term 2: "Getting the Headcount Right at Basil & Brass".

**Verified (last full run, 29 November 2026):** 917 automated unit, property and integration tests across 40 files (engine, reply reader, data and mail layer, API, UI helpers) · typecheck and production build clean · 36 browser tests plus a control audit that clicks every button and link on all 12 pages and a live event page (desktop and phone width) · a marker-style script of 137 cases (valid scenarios and 97 invalid or edge inputs) against the live site · a real end-to-end run with live email through Gmail · Gemini reply reader scored on 251 labelled replies: 99.6% intent accuracy, every seat count and dietary reading right, zero false "yes" (this set was also used to tune the prompt, so treat it as an upper bound; on 54 replies held out beforehand it was 96.3%).

## The problem, and the result it has to deliver

From the brief (these are the case's numbers, not measurements of this software):

- Basil & Brass, an events agency in Pune, runs about 15 client dinners and offsites a month, each with 40 to 120 guests.
- Today an executive emails the list, chases replies and keeps a spreadsheet tally.
- The final headcount is wrong for about one event in three, and each time the caterer over-orders, costing the agency 40,000 to 60,000 rupees.
- The host should upload the guest list and get a reliable headcount and a dietary summary back, with nobody chasing a guest.

The design answer: **Gemini reads, code decides.** A model turns a guest's words into structured facts (coming or not, how many extra seats, dietary needs). A deterministic engine owns every decision that costs money. The same inputs give the same headcount every time, and the database repeats the rules that matter, so a bug in the code cannot break them.

## How it works at a glance

```
 Host uploads .xlsx
        │
        ▼
 Validate (all problems at once) ──problem──► host emailed, nothing goes to guests
        │ ok
        ▼
 Run created ──► one first email per guest (reply-to carries a per-guest token)
        │
        │            every minute: Supabase pg_cron ─┐   safety net: GitHub Actions ─┤
        │            any page or API read (lazy tick) ┴──► tick: read replies, send what is due
        ▼
 Guest replies ──► Reply reader: rules + Gemini, cross-checked (disagree = unclear)
        │
        ▼
 Engine: state machine ─► reminders (max 2) · one clarification · seating (VIPs first, then reply order)
        │
        ▼  window closes
 Host gets ONE "Final headcount"  ·  one "ESCALATION [G00x]" per silent VIP  ·  guests told confirmed or waitlisted
```

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The course component map: [docs/COMPONENTS-MAP.md](docs/COMPONENTS-MAP.md) ([PDF](docs/Components-Map.pdf), [SVG](docs/Components-Map.svg)).

## The twelve rules of the brief, and where each is enforced

| # | Rule | Engine | Database or mail layer | Test |
|---|---|---|---|---|
| 1 | Input is one `.xlsx`: sheet **Guests** (`guest_id`, `name`, `email`, `vip`) and sheet **Event** (`event_id`, `event_name`, `venue_capacity`, `host_email`, `reminder_gap_minutes`, `rsvp_window_minutes`), one data row | `parseAndValidateRoster` | `runs` CHECKs: capacity, gap and window above zero | `parseAndValidateRoster: a good file` (tests/engine/roster.test.ts) |
| 2 | Every guest gets one first email asking: coming? bringing anyone? dietary needs? | `planDue` (INITIAL), `renderGuestEmail` | unique outbound index on (run, guest, kind, seq) | `INITIAL goes to every guest exactly once even when submit is followed by many ticks` (tests/service/lifecycle.test.ts) |
| 3 | Reminders after the gap, at most two | `planDue`, `latestReminderSlot` | CHECK: REMINDER seq is 1 or 2 | `never a third` (tests/engine/plan.test.ts); `the database refuses what the brief forbids: reminder 3, ...` (tests/db/db.test.ts) |
| 4 | Nobody who declined or asked to be left alone is emailed again | `foldGuest` sets `doNotContact`; `planDue` skips | trigger `guard_no_contact` | `nobody who declined or opted out is ever contacted again` (plan.test.ts); `do-not-contact is enforced by the database even if the engine plans the send` (tests/service/exactly-once.test.ts) |
| 5 | "Maybe" or unclear gets one clarifying email; still unclear means not attending | `foldGuest` (CLARIFYING, UNCLEAR_FINAL), `planDue` (CLARIFY) | CHECK: CLARIFY seq is 1 | `the one clarifying email` group (plan.test.ts); `A14: a VIP who was unclear and never resolved is DECLINED with the reason` (tests/engine/outcome.test.ts) |
| 6 | Plus-ones take seats; capacity covers guests plus plus-ones and is never exceeded | `allocate`, `capacityGuard` | engine only (seat totals are derived, not stored) | `never exceeds capacity; every party appears exactly once; seats are never split` (tests/engine/properties.test.ts) |
| 7 | Over capacity: VIPs first, then reply order; the rest are told they are waitlisted | `comparePriority`, `allocate`, `renderGuestEmail` (WAITLISTED_NOTICE) | | `VIPs first, then earlier repliers, then roster index` (outcome.test.ts); `over capacity: VIPs first, the rest in reply order, the others are told they are waitlisted` (lifecycle.test.ts) |
| 8 | A VIP silent at close is not counted and the host is told | `computeFinal` (silent VIPs, escalations) | | `escalations are exactly the VIPs with no reply and no host decision` (properties.test.ts) |
| 9 | Only guests and the host are contacted, never the caterer | no caterer address exists | `assertRecipientAllowed` before the transport; trigger `guard_recipient` | `no message in a whole lifecycle is ever addressed to anyone but the host or a guest of the run` (exactly-once.test.ts); `the database refuses any recipient that is not the host or a guest of the run` (db.test.ts) |
| 10 | At close, one email `Final headcount`: a line per guest, total headcount, dietary counts; the silent VIP gets a separate `ESCALATION [G004]` | `buildFinalEmail`, `computeFinal`, `parseFinalEmail` | one outbound FINAL_HEADCOUNT per run; CLOSING then CLOSED is one-way | `the Final headcount email, exactly` (outcome.test.ts); `two ticks racing the close send exactly one Final headcount` (exactly-once.test.ts) |
| 11 | Every subject starts with the event id, `[EV-01]` | `subjectEventId`, used by every renderer | | `subject starts with [EVENT-ID] and has plain text and HTML` (tests/engine/emails.test.ts) |
| 12 | A bad file tells the host what is wrong and nothing goes to guests | `parseAndValidateRoster` (all problems in one pass), `renderRosterProblemEmail` | no run is created, so no guest rows or mail exist | `a bad roster with a valid host address: 422, the host is told (subject starts with the event id), no guest is emailed` (tests/service/edges.test.ts); the exceptions table in `scripts/grader-sim.ts` |

## Features

**The machine** (the part the brief requires)

- Roster intake by file picker or API (multipart, raw bytes, or base64 JSON), with a "check without sending" mode and a downloadable template.
- Validation with sheet, row and column for every problem, warnings kept apart from errors.
- First emails, two reminders at most, one clarifying email, window close, confirmed and waitlisted notices.
- Reply reading by Gemini with a deterministic rules reader that cross-checks it and takes over if Gemini is down.
- Seating by the brief's priority; one `Final headcount` email in the exact format; escalations.
- The Mail Room: every email in and out with its exact subject and body.
- A REST API with OpenAPI, and a demo clock that plays a 45-minute window in under a minute at 60x speed (sandbox only).

**The theatre** (beyond the brief)

- **The Stage** on each event page: a seat map where each chair is a unit of capacity, guest cards on occupied chairs, waitlisted guests waiting in the wings, and an accessible table view beside it.
- **A personal RSVP link** in every invitation, reminder and clarifying email: a signed link to a public page (`/rsvp/<token>`, no login) where a guest answers yes, no or "Not sure yet", says how many are coming with them and their dietary needs, and can stop further email. The answer goes through the very same pipeline as an email reply, so every rule of the brief still holds; "Not sure yet" triggers the one clarifying email. Needs `APP_URL` and a signing secret (see below); without them the emails simply carry no link.
- **Event details and a calendar invite.** The Event sheet may carry optional columns (`event_date_time`, `duration_minutes`, `venue_name`, `venue_address`, `dress_code`, `notes`; template: `public/BasilBrass_Input_Template_with_details.xlsx`). Guest emails and the RSVP page then show a "When and where" block, and the confirmation email carries a `.ics` calendar file. A bad optional value is a warning, never an error: the brief's roster still works unchanged.
- **Event-night check-in.** A Check-in tab on the event page, available once the window has closed: tick guests off as they arrive ("All here" or a count), and the Stage glows for the arrived. Counting people through the door never changes seating, the Final headcount or any email, and the database refuses a check-in on an open run or for a guest who is not attending.
- **A Needs-you inbox** (`/needs-you`): everything across all events that a person should act on, ranked by urgency: silent VIPs, a window about to close, bounced addresses, failed or stuck sends, unmatched replies and more. Read only.
- **A read-only client view**: the host makes a link; the agency's client opens it with no login and watches the room fill. It shows first names and seat status only, through an explicit allow-list: no email addresses, no messages, no host details.
- **Allergy flagging** in the caterer brief: nut and shellfish allergies and any free-text allergy are singled out per party, because an allergy is not a preference.
- **Branded HTML guest emails** (header, status chip, numbered question cards, deadline callout); the plain-text version is unchanged.
- **Pages:** Home, Green Room (upload and check a roster), Season (all events), the event page, Needs you, Mail Room, Insights, Ask, How it works, Trust, API docs, and a Sample show that plays a whole 40-guest event in about 45 seconds in sandbox mode.
- "Why this number" for each guest: their own words, what was understood, and the rule that decided their status.
- Host controls that are real: close the window now, cancel a run, and the host's call on a silent VIP (a seat count with a required reason, written to the audit log).
- A caterer brief the host can print or copy and send themselves; the system never contacts the caterer.
- Motion and animated explainer diagrams (a shared motion kit that respects reduced-motion) on the How it works and Trust pages; presentation only.

## API quickstart

Full reference: [docs/API.md](docs/API.md) and `GET /api/openapi.json`.

```bash
export BASE=https://basilandbrassevents.vercel.app

# check a roster without sending anything
curl -sS -X POST "$BASE/api/validate" -F "file=@roster.xlsx"

# upload it in sandbox mode with a demo clock (nothing leaves the system; 60x speed)
curl -sS -X POST "$BASE/api/events?mail_mode=sandbox&clock_speed=60" -F "file=@roster.xlsx"
# -> 201 { "ok": true, "runId": "...", "eventId": "EV-01", "guestCount": 3, "firstEmailsSent": 3, ... }

# a guest replies
curl -sS -X POST "$BASE/api/events/$RUN_ID/replies" -H "Content-Type: application/json" \
  -d '{"guest_id":"G001","body":"Yes, I will be there and bringing my wife. We are both vegetarian."}'

# watch the run, then read the final email once the window has closed
curl -sS "$BASE/api/events/$RUN_ID"
curl -sS "$BASE/api/events/$RUN_ID/final"

# on the night (only once the run is closed): G001 arrives with the whole party, or with one of two
curl -sS -X POST "$BASE/api/events/$RUN_ID/checkin" -H "Content-Type: application/json" -d '{"guest_id":"G001","present":true}'
curl -sS -X POST "$BASE/api/events/$RUN_ID/checkin" -H "Content-Type: application/json" -d '{"guest_id":"G002","arrived":1}'

# make a read-only client link, and read what the client sees (no emails in it)
curl -sS -X POST "$BASE/api/events/$RUN_ID/share"      # -> { "ok": true, "runId": "...", "url": "https://.../view/<token>" }
curl -sS "$BASE/api/view/$VIEW_TOKEN"

# the "Needs you" inbox across all events
curl -sS "$BASE/api/attention"

# a guest's own page and calendar file (the token is the one in their email's link)
curl -sS "$BASE/api/rsvp/$RSVP_TOKEN"
curl -sS "$BASE/api/rsvp/$RSVP_TOKEN/calendar"
curl -sS -X POST "$BASE/api/rsvp/$RSVP_TOKEN" -H "Content-Type: application/json" \
  -d '{"coming":"yes","extraSeats":1,"dietary":["vegetarian"]}'
```

The sample roster is [`public/BasilBrass_Input_Template.xlsx`](public/BasilBrass_Input_Template.xlsx); the same with the optional when-and-where columns is [`public/BasilBrass_Input_Template_with_details.xlsx`](public/BasilBrass_Input_Template_with_details.xlsx). Sandbox runs store mail in the Mail Room only. A run without `mail_mode=sandbox` sends real email to real addresses, within the daily cap; guests on reserved domains such as `example.com` are always kept in sandbox.

## Run it locally

Needs Node 20 or newer (CI uses 22).

```bash
git clone https://github.com/siddhantbassi-commits/basilandbrassevents.git
cd basilandbrassevents
npm install
DATABASE_URL= ALLOW_EPHEMERAL_DB=1 MAIL_MODE=sandbox npm run dev
```

That starts the app at http://localhost:3000 with an in-memory database (it forgets everything on restart) and no mail leaving your machine. Without `GEMINI_API_KEY` replies are read by the rules reader only. To use the real thing, copy `.env.example` to `.env.local` and fill in the names listed in [docs/ENVIRONMENT.md](docs/ENVIRONMENT.md). To prepare a Postgres database run `npm run db:migrate`. To see the guest RSVP link in sandbox emails on your machine, also set `APP_URL=http://localhost:3000` and any `CRON_SECRET` (or `RSVP_SECRET`) in `.env.local`.

## Test it

```bash
npm run check                                   # typecheck and the full vitest suite
npx tsx scripts/grader-sim.ts                   # grader simulator against http://localhost:3000
npm run e2e                                     # Playwright browser tests (needs a production build: npx next build)
BASE_URL=https://basilandbrassevents.vercel.app npx tsx scripts/grader-sim.ts   # against the live site
```

The strategy (unit, property, oracle, break-it, golden set, simulator, chaos, load, UI) is in [docs/TESTING.md](docs/TESTING.md), with the counts from the last full run.

## Verified end to end

A real run on production with live Gmail: 7 guests, capacity 5, a one-minute reminder gap and a five-minute window. The host received exactly one Final headcount:

```
G001 | NO_REPLY | 0
G002 | ATTENDING | 2
G003 | WAITLISTED | 0
G004 | DECLINED | 0
G005 | ATTENDING | 3
G006 | DECLINED | 0
G007 | WAITLISTED | 0

Total headcount: 5

Dietary requirements:
vegan: 2
vegetarian: 1
```

plus one `ESCALATION` for the silent VIP. Outbound mail was 7 INITIAL, 4 REMINDER, 1 CLARIFY, 1 ESCALATION, 1 FINAL_HEADCOUNT, 2 CONFIRMED and 2 WAITLISTED_NOTICE. The script is `scripts/live-e2e.ts`.

## How it deploys

- Push to `main` on GitHub; Vercel builds and deploys that commit to production (region `bom1`, Mumbai). The footer and `GET /api/health` show the commit, so the live code can be matched to the repository.
- Data lives in Supabase Postgres in Mumbai. Migrations in `supabase/migrations` (four so far, including `20261130000100_checkin.sql` and `20261201000100_event_details.sql`) are applied by `npm run db:migrate`. **Apply migrations with `npm run db:migrate` before deploying code that needs them**: new code that reads a new column fails against a database that does not have it yet. The app also applies pending migrations when it first connects, but do not rely on that for the first request after a deploy.
- Vercel environment: besides the database and mail variables, set `APP_URL` (the public address) and `CRON_SECRET`; `RSVP_SECRET` is optional (the RSVP and client links are signed with it, or with a key derived from `CRON_SECRET`). Without `APP_URL` and a secret the emails carry no RSVP link and client links are switched off. All names are in [docs/ENVIRONMENT.md](docs/ENVIRONMENT.md).
- Time is driven by a Supabase `pg_cron` job that calls `/api/worker/tick` every minute (created by `scripts/schedule-tick.mjs`), with `.github/workflows/tick.yml` as a five-minute safety net. Any read of a run also processes what is due, so a late scheduler never loses an email.
- GitHub Actions CI (`.github/workflows/ci.yml`): install, typecheck, unit and API tests, secret scan, build. The Playwright browser tests (`npm run e2e`, or `npm run e2e:live` against the deployed site) are run by hand, not in CI.

## Stack

Next.js 16 (App Router), React 19, TypeScript, Supabase Postgres (`pg`), PGlite for local and test databases, Gemini over plain REST, Nodemailer (SMTP) and ImapFlow (IMAP) over a Gmail app password, ExcelJS, Zod, Motion, vitest and fast-check, Vercel, GitHub Actions.

## Safety rails

- No login (the brief's link must open for anyone), so protection is built in: per-address rate limits (200 uploads per hour, 120 replies per minute, hashed addresses), a limit on events open at once, a daily cap on live email, and a kill switch.
- The recipient guard allows only the run's host and its guests, in code and in a database trigger. There is no caterer address anywhere in the system.
- Guest text is untrusted: delimited, scanned, read one reply at a time, never combined with other guests or the host, and its output is clamped and cross-checked.
- Row level security on every table with no policy; the public database API can read and write nothing.
- Secrets live only in `.env.local`, Vercel and GitHub secrets; CI scans for them (`scripts/secret-scan.mjs`).
- Spreadsheet formulas and HTML in names are neutralised on display and export.
- The guest RSVP link and the client link are stateless signed tokens (HMAC-SHA256, constant-time compare, different labels so one never opens the other); every invalid token gets the same plain 404. The client view is built by copying an allow-list of fields, so a field added later cannot leak, and it never carries email addresses.
- Optional event details are checked twice, in the roster reader and by database CHECKs, so a multi-line value (a header or calendar injection vector) cannot be stored; the `.ics` file never contains the host's address.

## What is deliberately not built

No email to the caterer (the host gets a brief to send themselves). No third reminder. No second Final headcount email. No accounts, passwords or roles. No dummy buttons: anything in the interface does something.

## Limits and assumptions

The brief is silent in places. These are my readings, each one line in code (`docs/CONTRACTS.md` is authoritative):

- **A1** Subjects read `[EV-01] Final headcount`, `[EV-01] ESCALATION [G004]` and `[EV-01] Roster could not be processed`: the event id first, then the brief's words.
- **A2** The number after `ATTENDING` is seats: the guest plus plus-ones. DECLINED, WAITLISTED and NO_REPLY always print 0.
- **A3** A guest who is still unclear after the clarification, or who asked to be left alone, prints as `DECLINED | 0`. The real reason is kept in the app.
- **A4** Seating walks the priority list (VIPs, then reply order, then roster order). A party is seated only if it fits whole; otherwise it is waitlisted and the walk goes on, so a later, smaller party may still fit. Parties are never split.
- **A5** "Order they replied" is the time of the reply that made the answer final; a clarification answer counts from when it arrived.
- **A6** Seats are provisional while the window is open and frozen at close. Guests get one notice, confirmed or waitlisted, at close. There are no acknowledgement emails.
- **A7** Reminder 1 is due at start plus one gap, reminder 2 at start plus two gaps, only to guests with no reply of any kind and only before the window closes. A guest who owes an answer to the clarifying email gets no reminder. If a late tick finds both overdue, one reminder goes out.
- **A8** Dietary counts are per person and only for seated guests. "I'm vegetarian, my wife is vegan" counts one of each. Free-text phrases map onto a fixed list of labels.
- **A9** Replies after the window closes are stored and shown but never change what was sent.
- **A10** A guest who declined and writes again inside the window is read and counted; they are still not emailed.
- **A11** An out-of-office is not a reply. A bounce marks the guest unreachable and stops their reminders; the status stays NO_REPLY.
- **A12** Uploading the same event id twice makes two independent runs, each with its own reply tokens.
- **A13** The window closes exactly at its time. The host can also close it early.
- **A14** A VIP who replied "maybe" and never resolved it counts as not attending and is not escalated (escalation is only for VIPs with no reply at all).
- **A15** A guest who is clearly coming but whose number of extras stays unclear after the clarification is seated alone and flagged. More than six extras is treated as unclear.

Other honest limits:

- There are no accounts (the brief requires a link that opens for anyone), so these links are shared secrets, not permissions: anyone who holds a client link sees that event's redacted room, and the API is open to anyone who knows an event id. The client view hides personal data; it is not an access-control system.
- The mailbox is one shared Gmail account; Gmail's own sending limits apply, which is why live mail has a daily cap.
- Replies are read by Gemini with a rules cross-check. Unusual phrasing can cost a guest one extra clarifying email. It is designed never to turn a doubtful reply into a seat.

## Built with

Designed and built by Siddhant Bassi, with Claude Code (Anthropic) as a coding collaborator. Reply reading uses Google Gemini. Code is MIT licensed ([LICENSE](LICENSE)).
