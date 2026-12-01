# Curtain Call HTTP API

Base URL: `$BASE` (for example `http://localhost:3000` or the deployed Vercel URL). The machine-readable description is `GET /api/openapi.json` (OpenAPI 3.1).

```bash
export BASE=http://localhost:3000
```

Rules that hold for every endpoint:

- Every response is JSON with `Cache-Control: no-store`. Every error has the shape `{ "ok": false, "message": "...", "errors": [Issue] }` where an Issue is `{ severity, code, sheet?, row?, column?, guestId?, message }`. A failure never contains stack traces, SQL or file paths.
- CORS is open: `Access-Control-Allow-Origin: *` for GET, POST and OPTIONS.
- `:id` is the `runId` from the upload response (a UUID). An event id such as `EV-01` also works and means the newest run of that event id. Unknown or malformed ids answer `404`.
- Times are epoch milliseconds. Under the demo clock (`clock_speed`, sandbox runs only) `now` and `closesAt` are virtual time.
- Status codes: `200`/`201` success, `400` bad request (empty body, bad JSON, bad option), `401` wrong or missing worker secret, `404` unknown id, `405` wrong method, `409` action refused (already closed), `413` file over 2 MB, `415` not an xlsx or unsupported content type, `422` roster problems, `429` rate limited, `500` unexpected, `503` database or mail layer down.

## 1. Upload a roster: `POST /api/events`

Aliases with identical behaviour: `POST /api/upload`, `POST /api/rosters`. Options: `mail_mode` (`sandbox` or `live`) and `clock_speed` (a number, sandbox only) as query parameters, multipart text fields, or JSON fields. Sandbox runs never send to the internet: messages are stored with status `sandboxed`.

```bash
# multipart (the field name can be anything)
curl -sS -X POST "$BASE/api/events?mail_mode=sandbox&clock_speed=60" -F "file=@roster.xlsx"

# raw bytes
curl -sS -X POST "$BASE/api/events?mail_mode=sandbox" \
  -H "Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" \
  --data-binary @roster.xlsx

curl -sS -X POST "$BASE/api/events" -H "Content-Type: application/octet-stream" --data-binary @roster.xlsx

# JSON with base64 (a data: URL prefix is tolerated)
curl -sS -X POST "$BASE/api/events" -H "Content-Type: application/json" \
  -d "{\"file_base64\": \"$(base64 < roster.xlsx | tr -d '\n')\", \"mail_mode\": \"sandbox\", \"clock_speed\": 60}"
```

`201 Created`:

```json
{
  "ok": true,
  "runId": "6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11",
  "eventId": "EV-01",
  "guestCount": 3,
  "warnings": [],
  "firstEmailsSent": 3,
  "mailMode": "sandbox",
  "links": {
    "view": "http://localhost:3000/api/events/6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11",
    "final": "http://localhost:3000/api/events/6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11/final",
    "messages": "http://localhost:3000/api/events/6f1d2c1e-5b8a-4f6e-9a57-0b2f4f1e7c11/messages"
  }
}
```

`422 Unprocessable Entity` lists every problem found in one pass; nothing is sent to guests and the host is emailed when a valid host address could be read:

```json
{
  "ok": false,
  "message": "The roster has 2 problems.",
  "errors": [
    { "severity": "error", "code": "BAD_NUMBER", "sheet": "Event", "row": 2, "column": "venue_capacity", "message": "..." },
    { "severity": "error", "code": "GUEST_BAD_EMAIL", "sheet": "Guests", "row": 4, "column": "email", "guestId": "G003", "message": "..." }
  ],
  "warnings": [],
  "hostNotified": true
}
```

Other failures: empty body `400`, wrong content type or not an xlsx `415`, larger than 2 MB `413` (checked on `Content-Length` first and on the real byte count), rate limited `429` (with `Retry-After`).

## 2. Check a roster without sending anything: `POST /api/validate`

Same body as above. Creates no run and sends no email.

```bash
curl -sS -X POST "$BASE/api/validate" -F "file=@roster.xlsx"
```

`200 { "ok": true, "valid": true, "eventId": "EV-01", "guestCount": 3, "errors": [], "warnings": [] }`, or the same error statuses as the upload (`422` roster problems, `415`, `413`, `400`) with `"valid": false`.

### Optional event details: when and where

Beyond the brief, the `Event` sheet may carry **optional** columns (header matching ignores case, spaces, underscores, hyphens and dots, like every other header). With none of them present everything behaves exactly as before.

| Column | Meaning |
|---|---|
| `event_date_time` (also `event_date`, `date_time`, `starts_at`) | When it happens, **India time (Asia/Kolkata)**: an Excel date or date-time cell, `2026-12-12 19:30`, `2026-12-12T19:30`, or text like `12 Dec 2026 7:30 pm`. A date with no time is date-only (an all-day calendar entry). An explicit `Z` or `+hh:mm` offset is honoured. |
| `duration_minutes` | 15 to 1440. Default 180 when blank. |
| `venue_name`, `venue_address`, `dress_code`, `notes` | One clean line each (control characters and line breaks are replaced by spaces), at most 120, 240, 80 and 500 characters. |

A value that cannot be read (an unparseable date, a bad duration) or that had to be shortened is a **warning** with code `BAD_OPTIONAL_FIELD`, and that one field is ignored: it never stops a valid roster. `POST /api/validate` returns the details it found as `details` (`startMs`, `dateOnly`, `durationMinutes`, `venueName`, `venueAddress`, `dressCode`, `notes`), and `GET /api/events/:id` carries the same object as `run.details` (absent when the sheet had none), so a page header can show it.

When present, the details appear in the invitation, reminder and clarifying emails (a "When and where" block before the opt-out line), in the confirmation email (same block, plus an attached `invite.ics`), on the guest's RSVP page (everyone except a guest who declined) and in the caterer brief. Subjects, limits, the Final headcount and escalation emails, the waitlist notice and the rule that the caterer is never contacted do not change. In the Mail Room a confirmation email that carries an invite shows the line `[attachment: invite.ics]`.

`GET /api/rsvp/:token/calendar` returns that guest's calendar file (`Content-Type: text/calendar`, `Content-Disposition: attachment; filename="invite.ics"`; the one non-JSON success response in this API). A bad token, a cancelled event or an event with no date is a `404`.

## 3. List runs: `GET /api/events`

```bash
curl -sS "$BASE/api/events?limit=20"
```

`{ "ok": true, "count": 1, "events": [ { "runId", "eventId", "eventName", "phase", "startedAt", "closesAt", "capacity", "guests", "headcount", "mailMode" } ] }`. Add `tick=0` to skip the lazy processing.

## 4. Watch a run: `GET /api/events/:id`

```bash
curl -sS "$BASE/api/events/$RUN_ID"
```

Returns the full RunView (`run`, `now`, `outcome`, `final`, `warnings`, `counts`, `nextDueAt`, `open`) plus flat fields for scripts (also repeated under `summary`):

```json
{
  "ok": true, "status": "OPEN", "phase": "OPEN", "open": true, "closed": false,
  "runId": "...", "eventId": "EV-01", "headcount": 17, "capacity": 60, "seatsFree": 43,
  "attending": 9, "declined": 2, "waitlisted": 0, "noReply": 29, "silentVips": ["G004"],
  "dietary": { "vegan": 2 }, "closesAt": 1795002700000, "secondsRemaining": 1200,
  "guests": [ { "guestId": "G001", "name": "Asha", "status": "ATTENDING", "seats": 2, "vip": false } ]
}
```

`status` is one of `OPEN`, `CLOSING`, `CLOSED`, `CANCELLED`. `secondsRemaining` is real seconds. Each read first processes anything that is due (reminders, close).

## 5. The final headcount: `GET /api/events/:id/final`

```bash
curl -sS "$BASE/api/events/$RUN_ID/final"
```

While open: `{ "ok": true, "closed": false, "closesAt": 1795002700000, "secondsRemaining": 1200 }`. Once closed:

```json
{
  "ok": true, "closed": true,
  "subject": "[EV-01] Final headcount",
  "body": "G001 | ATTENDING | 2\nG002 | DECLINED | 0\nG003 | NO_REPLY | 0\n\nTotal headcount: 2\n\nDietary requirements:\nvegan: 1\n",
  "lines": [ { "guestId": "G001", "status": "ATTENDING", "seats": 2 }, { "guestId": "G002", "status": "DECLINED", "seats": 0 }, { "guestId": "G003", "status": "NO_REPLY", "seats": 0 } ],
  "totalHeadcount": 2,
  "dietary": { "vegan": 1 },
  "escalations": [ { "guestId": "G004", "subject": "[EV-01] ESCALATION [G004]", "body": "..." } ]
}
```

`lines`, `totalHeadcount` and `dietary` are parsed from the real email text. `dietary` is `{}` when the email says `none`.

## 6. The mail room: `GET /api/events/:id/messages`

```bash
curl -sS "$BASE/api/events/$RUN_ID/messages"
curl -sS "$BASE/api/events/$RUN_ID/messages?direction=OUT&guest_id=G001"
```

`{ "ok": true, "runId", "count", "messages": [ { id, guestId, direction, kind, seq, to, from, subject, body, status, at } ] }`. `kind` is `INITIAL`, `REMINDER`, `CLARIFY`, `CONFIRMED`, `WAITLISTED_NOTICE`, `FINAL_HEADCOUNT`, `ESCALATION`, `ROSTER_PROBLEM`, `REPLY`, `BOUNCE` or `OTHER`.

## 7. Post a guest reply: `POST /api/events/:id/replies`

Hands a reply to the service as if it had arrived by email (real replies arrive through the mailbox on each tick).

```bash
curl -sS -X POST "$BASE/api/events/$RUN_ID/replies" -H "Content-Type: application/json" \
  -d '{"guest_id":"G001","body":"Yes, I will be there and bringing my wife. We are both vegetarian."}'
```

Tolerant field names: `guest_id` or `guestId`; `body`, `text` or `message`; `message_id` or `messageId`; optional `from`, `to`, `subject`, `in_reply_to`, `at` (epoch ms or ISO time). Without `guest_id`, `from` (sender address) is used to find the guest. Form-urlencoded and `text/plain` (with `?guest_id=G001`) also work.

Returns the service result: `{ "ok": true, "matched": true, "guestId": "G001", "intent": "COMING", "late": false, "duplicate": false }` or `{ "ok": true, "matched": false, "reason": "UNMATCHED" | "AUTO_REPLY" | "BOUNCE" | "LATE" | "RUN_CLOSED" }`. Errors: `400` missing guest or text, `404` unknown run or guest.

## 8. Host actions

```bash
# close the window now (sends the Final headcount email immediately)
curl -sS -X POST "$BASE/api/events/$RUN_ID/close"

# cancel the run (no more emails, no final email)
curl -sS -X POST "$BASE/api/events/$RUN_ID/cancel"

# count a silent VIP with 2 seats (before close only)
curl -sS -X POST "$BASE/api/events/$RUN_ID/override" -H "Content-Type: application/json" \
  -d '{"guest_id":"G004","seats":2,"reason":"Confirmed by phone"}'
```

`200 { "ok": true, "runId", "message" }`. `409` when the service refuses (already closed), `400` for a bad `seats` (whole number 0 to 1000) or missing `guest_id`.

### Event-night check-in: `POST /api/events/:id/checkin`

Beyond the brief. After the window has closed the host (or a door person) taps guests off as they arrive. It only counts people through the door: it sends no email and never changes the seating, the Final headcount or any limit.

```bash
# 2 of the party have arrived (an absolute count, so repeating it changes nothing)
curl -sS -X POST "$BASE/api/events/$RUN_ID/checkin" -H "Content-Type: application/json" -d '{"guest_id":"G004","arrived":2}'
# the whole party is here (present: false means nobody)
curl -sS -X POST "$BASE/api/events/$RUN_ID/checkin" -H "Content-Type: application/json" -d '{"guest_id":"G004","present":true}'
```

`200 { "ok": true, "guestId", "name", "arrived", "seats", "changed", "totalArrived", "totalExpected" }`. Errors: `400` missing `guest_id`, `404` unknown event or guest, `409` the run is not closed yet (or was cancelled) or the guest is not ATTENDING, `422` `arrived` missing, not a whole number, negative or more than the seats the party holds, `503` database down. Each change is in the audit log (`actor: host`, `action: CHECKIN`, `detail: { before, after, seats }`). `GET /api/events/:id` then carries `arrived` (guest id to count, only guests with someone through the door) and `counts.arrivedPeople` once the run is closed.

## 9. Worker tick: `POST /api/worker/tick`

Processes everything due. Needs the secret in `x-cron-secret` or as a bearer token; `401` otherwise. `GET` is accepted too (Vercel Cron uses GET with the bearer header).

```bash
curl -sS -X POST "$BASE/api/worker/tick" -H "x-cron-secret: $CRON_SECRET"
curl -sS -X POST "$BASE/api/worker/tick" -H "Authorization: Bearer $CRON_SECRET"
```

`{ "ok": true, "runsChecked": 2, "sent": 5, "closed": 1, "repliesRead": 3, "errors": [] }`. The GitHub workflow `.github/workflows/tick.yml` calls this every 5 minutes.

## 10. Health and OpenAPI

```bash
curl -sS "$BASE/api/health"
curl -sS "$BASE/api/openapi.json"
```

Health is always HTTP 200: `{ "ok": true, "db": true, "ai": true, "mail": { "mode": "sandbox", "smtp": false, "imap": false }, "commit": "a1b2c3d", "service": "curtain-call", "time": "..." }`. Unconfigured mail is reported, not fatal. If the service layer cannot report at all the body says `"ok": false, "degraded": true` and lists the problem.

## 11. Beyond the brief: the Needs-you inbox and the read-only client view

Neither sends an email, and neither can change seating, a limit or the Final headcount.

**`GET /api/attention`** is the inbox: everything a person should act on across the 60 most recent events, ranked (urgent, then soon, then heads-up, then nearest deadline, then oldest). `tick=0` skips the lazy tick; `limit` is 1 to 60. It never waits more than about 8 seconds (`partial: true` when it gave up on a slow run).

```bash
curl -sS "$BASE/api/attention"
# { "ok": true, "items": [ { "id": "SILENT_VIP:<runId>:G004", "severity": "urgent", "kind": "SILENT_VIP", "runId": "...", "eventName": "Autumn Gala",
#     "guestName": "Meera Iyer", "title": "VIP Meera Iyer has not replied", "detail": "The window closes in 42 minutes and ...", "href": "/events/<runId>#guests", "dueAt": 1795002700000 } ],
#   "counts": { "urgent": 1, "soon": 0, "headsUp": 0 }, "generatedAt": 1795000100000, "partial": false }
```

Kinds and when they are urgent: `SILENT_VIP` (an open run, a VIP with no reply; urgent when the window closes within 60 minutes), `CLOSING_SOON` (open run closing within 60 minutes with undecided guests; urgent within 15), `BOUNCED_ADDRESS`, `SEND_FAILED` (a failed or long-queued message; a Final headcount or ESCALATION email that did not send is always urgent), `UNMATCHED_REPLY`, `UNCLEAR_STUCK`, `PLUS_ONE_UNKNOWN`, `WAITLIST_PRESSURE`, `OVER_CAPACITY_WARNING`. Cancelled runs give nothing; a run closed more than 48 hours ago gives nothing except an unsent host email. The rules live in `src/lib/attention/rules.ts` (pure, tested).

**`POST /api/events/:id/share`** returns `{ "ok": true, "url": "https://.../view/<token>" }`, a shareable live link for the agency's client. The token is stateless (HMAC, label `view:v1`, bound to the run only, the same secret as the RSVP link: `RSVP_SECRET`, else derived from `CRON_SECRET`, else the feature is off and this answers 503). An RSVP token never opens a view and a view token never opens an RSVP page.

**`GET /api/view/:token`** is what the page `/view/<token>` polls every 5 seconds. It returns a redacted picture built by copying an allow-list: event name and id, phase, countdown data, capacity, headcount, free seats, projected range, and per guest only an opaque id, "First L." name, status, seats, VIP flag, dietary labels and waitlist position. Never an email address, roster guest id, reason, audit or message text, mail count, warning, host address, event details, Final headcount email text, escalation or bounce flag (`src/lib/share/redact.ts`, with tests that serialise the whole object and look for `@` and reason text). Any invalid token is the same plain `404`; a cancelled event is `410`. The page is `noindex` and `no-referrer`.

## Worked example: a full run

A sandbox run with a demo clock of 60 (one real second is one virtual minute). Use a roster whose Event sheet says `reminder_gap_minutes` 3 and `rsvp_window_minutes` 8, so the window lasts about 8 real seconds.

```bash
export BASE=http://localhost:3000

# 1. Validate (sends nothing)
curl -sS -X POST "$BASE/api/validate" -F "file=@roster.xlsx"

# 2. Upload and remember the run id
RUN_ID=$(curl -sS -X POST "$BASE/api/events?mail_mode=sandbox&clock_speed=60" -F "file=@roster.xlsx" \
  | node -e 'process.stdin.on("data",d=>console.log(JSON.parse(d).runId))')
echo "$RUN_ID"

# 3. Every guest got one INITIAL email (stored as sandboxed)
curl -sS "$BASE/api/events/$RUN_ID/messages?direction=OUT"

# 4. Guests answer
curl -sS -X POST "$BASE/api/events/$RUN_ID/replies" -H "Content-Type: application/json" \
  -d '{"guest_id":"G001","body":"Yes, count me in, plus one. I am vegetarian."}'
curl -sS -X POST "$BASE/api/events/$RUN_ID/replies" -H "Content-Type: application/json" \
  -d '{"guest_id":"G002","body":"Sorry, I cannot make it."}'

# 5. Watch the run (also triggers any due reminders)
curl -sS "$BASE/api/events/$RUN_ID" | node -e 'process.stdin.on("data",d=>{const v=JSON.parse(d);console.log(v.status,v.headcount,v.secondsRemaining)})'

# 6. Wait for the window to close, then read the final headcount
sleep 10
curl -sS "$BASE/api/events/$RUN_ID/final"
# -> "closed": true, "subject": "[EV-01] Final headcount",
#    lines G001 ATTENDING 2, G002 DECLINED 0, G003 NO_REPLY 0, "totalHeadcount": 2, "dietary": { "vegetarian": 1 }

# 7. A late reply changes nothing
curl -sS -X POST "$BASE/api/events/$RUN_ID/replies" -H "Content-Type: application/json" \
  -d '{"guest_id":"G003","body":"Actually I can come!"}'
curl -sS "$BASE/api/events/$RUN_ID/final"   # identical to step 6
```

## Grader simulator

`npx tsx scripts/grader-sim.ts` behaves like an automated marker against `BASE_URL` (default `http://localhost:3000`): health checks, about a dozen scripted scenarios with hand-written expected numbers, and about 80 invalid or edge inputs. Flags: `--only valid|exceptions|health`, `--concurrency N`, `--filter text`, `--speed N`, `--verbose`. It prints a PASS/FAIL table and exits non-zero on any failure.
