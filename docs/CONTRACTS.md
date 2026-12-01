# Contracts: read this before writing code

Curtain Call is built by several people at once. Four files fix the seams. Do not change them without telling the lead; adding optional fields or extra exports is fine.

| File | What it fixes | Owner of the implementation |
|---|---|---|
| `src/lib/types.ts` | Every shared type | Lead |
| `src/lib/engine/api.ts` | Pure engine functions (roster, fold, plan, seat, final, emails, reply token) | Agent A |
| `src/lib/ai/port.ts` | `readReply`, `readWithRules`, `stripQuotedText`, `detectAutoReply` | Agent C |
| `src/lib/app/service.ts` | The service layer the routes call | Agent B |
| `supabase/migrations/20261129000100_schema.sql` | The database (add new migrations, never edit this one) | Lead (B adds) |
| `src/lib/dietary.ts`, `src/lib/addresses.ts` | Dietary taxonomy, email validity, sandbox domains | Lead (done) |

**Principle:** Gemini reads, code decides. Deterministic engine, no I/O, no clock reads (pass `now`). Every guest's text is untrusted data.

## The brief, in one place

Input: `.xlsx` with sheet **Guests** (`guest_id`, `name`, `email`, `vip`) and sheet **Event** (`event_id`, `event_name`, `venue_capacity`, `host_email`, `reminder_gap_minutes`, `rsvp_window_minutes`, one data row). The `Event` sheet may also carry OPTIONAL columns `event_date_time`, `duration_minutes`, `venue_name`, `venue_address`, `dress_code`, `notes` (when and where; see docs/API.md). They change no rule below: a bad optional value is only a `BAD_OPTIONAL_FIELD` warning, subjects, limits, the Final headcount and escalation emails are unchanged, and the caterer is never contacted. Guests are reachable by email only. The system talks to guests and the host only, never the caterer.

1. Every guest is emailed once at the start: coming? bringing anyone? dietary requirements?
2. Non-repliers get a reminder after the gap; **at most two reminders**.
3. A declined guest, or anyone who asks to be left alone, is **never emailed again**.
4. "Maybe" or any unclear reply gets **one** clarifying email; still unclear after that means **not attending**.
5. Plus-ones take seats. Capacity covers guests plus plus-ones. Never exceeded.
6. Over capacity: **VIPs first**, then the others in the order they replied. Those who do not fit are told clearly they are **waitlisted**.
7. A VIP with no reply when the window closes is **not counted**, and the host is told straight away (separate email).
8. At window close the host gets **one** email, subject `Final headcount`, lines like `G001 | ATTENDING | 2`, then total headcount including plus-ones, then a count of each dietary requirement.
9. **Every** email subject starts with the event id: `[EV-01] ...`.
10. Bad file: host told clearly what is wrong, nothing goes to guests.

## Authoritative interpretations (A1 to A15)

- **A1** Subjects: `[EV-01] Final headcount`, `[EV-01] ESCALATION [G004]`, `[EV-01] Roster could not be processed`. Guest emails: `[EV-01] <something clear>`.
- **A2** The number after the status is **seats** (guest plus plus-ones). DECLINED, WAITLISTED and NO_REPLY always print `0`.
- **A3** Unclear after the clarification, and opt-out, print as **DECLINED | 0**. The true reason stays in `GuestRow.reason`.
- **A4** Seating: sort VIPs first, then by `decidedAt` ascending, then roster `idx`. Walk the list. A party is seated only if it fits **whole**; otherwise waitlisted, and the walk continues (a later, smaller party may fit). Waitlist positions follow walk order. Never split a party.
- **A5** `decidedAt` is the time of the reply that made the answer final (a later clarification answer counts from then).
- **A6** Seats are provisional while open, frozen at close. Guests are told confirmed / waitlisted at close only (kinds `CONFIRMED`, `WAITLISTED_NOTICE`). No acknowledgement emails, ever.
- **A7** Reminder k (1 or 2) is due at `startedAt + k*gap`, only to guests with **no reply of any kind**, only before `closesAt`. A guest awaiting an answer to the clarifying email is not "no reply": no reminder. Window closes at `startedAt + window`.
- **A8** Dietary counts are per **person** and only over **seated** people. "I'm vegetarian, my wife is vegan" gives vegetarian 1, vegan 1. A party's dietary list is whatever the last COMING reading states. Counts for `other` are listed under their own words when available, else "other".
- **A9** Replies after close are stored and shown, and never change what was sent. One Final headcount email only.
- **A10** A decliner who writes again inside the window is read again and counted (no emails to them either way).
- **A11** Auto-replies (out of office) are not replies. A bounce sets `bounced`; status stays NO_REPLY and the guest is excluded from reminders.
- **A12** The same event id may be uploaded many times; each upload is its own run (own `shortCode`, own mailbox token).
- **A13** Finalise exactly at `closesAt`. The host may also close now.
- **A14** A VIP who replied unclear and never resolved is counted not attending (DECLINED | 0 with reason "Unclear after clarification") and is NOT escalated; escalation is only for VIPs with no reply at all.
- **A15** COMING but the number of extras stays ambiguous after the clarification: seat the guest alone (1 seat), `plusOneUnknown = true`, flag in the UI. Extras above `MAX_EXTRA_SEATS` (6) are treated as ambiguous.

Reading to phase (engine): intent `COMING` with confidence >= `MIN_CONFIDENCE` and unambiguous extras gives COMING. `COMING` with ambiguous extras is treated like UNCLEAR about plus-ones (one CLARIFY, `clarifyAbout: "PLUS_ONES"`). `DECLINING` gives DECLINED. `OPT_OUT` gives OPTED_OUT (doNotContact). `UNCLEAR` or low confidence gives one CLARIFY, then UNCLEAR_FINAL if the next reply is unclear again (or at close if no answer). `AUTO_REPLY` is ignored by the engine (the service should not even store it as a reading). A newer resolving reply always overrides an older state until the window closes (A10), except that a doNotContact guest who then says they are coming becomes COMING again and stays emailable only for the closing notice.

## Validation (engine: `parseAndValidateRoster`)

Errors (stop; 422): missing `Guests` or `Event` sheet (name the sheets found); no guests; a missing required column (name it); missing or invalid guest email (row, guest id); missing guest id; duplicate guest id; missing `event_id` or `event_name`; missing or invalid `host_email`; `venue_capacity`, `reminder_gap_minutes`, `rsvp_window_minutes` not a positive whole number; `vip` not blank / Yes / No / Y / N / TRUE / FALSE / 1 / 0 / VIP (any case); more than one data row in `Event`; empty name; not xlsx / empty / corrupt / password-protected / too large (over 2 MB or over 2000 guests, zip bomb) with codes `NOT_XLSX`, `EMPTY_FILE`, `CORRUPT_FILE`, `TOO_LARGE`. Report ALL problems found in one pass, each with sheet, row, column, guest id where relevant, in plain English.
Warnings (proceed): duplicate guest emails; `reminder_gap_minutes` >= `rsvp_window_minutes` (no reminder can fire); roster larger than capacity (the waitlist will be used); extra sheets or columns ignored; names with leading `=`, `+`, `-`, `@` (neutralised on display).

## The email limits are enforced twice

In the engine (`planDue`) and in the database (`messages` CHECK and UNIQUE constraints, `guard_no_contact` trigger). A violation raising in the database must be treated by the service as a skipped send, not a crash.

## Time

Epoch milliseconds everywhere in code. Under the demo clock (sandbox runs only) the service computes a virtual `now = startedAt + (realNow - startedAt) * clockSpeed` and passes it to the engine.

## Mail

- Send via SMTP (Gmail app password): env `SMTP_USER`, `SMTP_APP_PASSWORD`, `MAIL_FROM_NAME`. Receive via IMAP on the same mailbox on each tick.
- Reply-to is a plus-address of `SMTP_USER`: `makeReplyAddress(SMTP_USER, run.shortCode, guest.idx)`. Inbound matching order: reply token in To/Delivered-To/subject, then `In-Reply-To` against stored `provider_message_id`, then sender address within open runs, else "unmatched".
- Sandbox: any recipient on a reserved domain (`isSandboxAddress`) is never sent to the internet; store the message with status `sandboxed`. `MAIL_MODE=sandbox` makes everything sandboxed.
- Never any recipient that is not a guest of the run or the run's host. A test asserts this.
- Daily cap on live sends (env `LIVE_MAIL_DAILY_CAP`, default 350). Over the cap, messages stay `queued` and are retried next tick.

## API (owner: Agent D, thin wrappers over the service)

`POST /api/events` (multipart field of any name, or raw `.xlsx` body, or JSON `{ "file_base64": "..." }`), `POST /api/validate` (same body, sends nothing), `GET /api/events` (list), `GET /api/events/:id` (RunView, lazy tick), `GET /api/events/:id/final` (parsed lines plus the raw email), `GET /api/events/:id/messages`, `POST /api/events/:id/replies`, `POST /api/events/:id/close`, `POST /api/events/:id/cancel`, `POST /api/events/:id/override`, `POST /api/events/:id/checkin` (event-night check-in, closed runs only, sends no mail), `POST /api/worker/tick` (secret header `x-cron-secret` or `Authorization: Bearer <CRON_SECRET>`), `GET /api/health`, `GET /api/openapi.json`. Errors are always JSON `{ ok:false, message, errors?: Issue[] }`. CORS open for GET.

## Final email format (exact)

```
G001 | ATTENDING | 2
G002 | DECLINED | 0
G003 | WAITLISTED | 0
G004 | NO_REPLY | 0

Total headcount: 57

Dietary requirements:
vegan: 3
vegetarian: 12
```

Guest lines are in roster order, one per guest. If no one has a dietary requirement, the last section reads `Dietary requirements:` followed by `none`. Subject `[EV-01] Final headcount`. Plain text only for the host's final email (an HTML part may mirror it).
