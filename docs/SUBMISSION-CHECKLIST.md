# Submission checklist

Marks from the rubric: Link opens 10, Case tests pass 20, Output as expected 15, Exceptions as expected 15, Demo video 20, GitHub repository 10, Vercel deployment 10. Total 100.

Do this in order. Tick a box only after you have seen the result yourself, not after reading that it should work.

Live site: https://basilandbrassevents.vercel.app
Repository: https://github.com/siddhantbassi-commits/basilandbrassevents

## 0. Freeze first

- [ ] The last commit is on `main` and CI is green (GitHub, Actions tab, the `CI` workflow for that commit: typecheck, tests, secret scan, build).
- [ ] No more pushes until the end of this list. Every push redeploys and changes the commit you are about to compare.
- [ ] **Migrations are applied to the production database before this code is live.** Four exist: `20261129000100_schema.sql`, `20261129000200_service_support.sql`, `20261130000100_checkin.sql`, `20261201000100_event_details.sql`. Run `npm run db:migrate` (with `DATABASE_URL` pointing at production) and confirm it reports nothing left to apply. Confirm in the Supabase SQL editor: `select column_name from information_schema.columns where table_name = 'guests' and column_name in ('arrived','arrived_at');` returns two rows, and `select column_name from information_schema.columns where table_name = 'runs' and column_name in ('event_start','event_date_only','event_duration_minutes','venue_name','venue_address','dress_code','event_notes');` returns seven. Code that reads these columns fails on a database that lacks them, so migrate first and deploy second.
- [ ] `npm run check` passes on a fresh clone: `git clone https://github.com/siddhantbassi-commits/basilandbrassevents.git && cd basilandbrassevents && npm install && npm run check`.

## 1. Link opens (10)

- [ ] Open https://basilandbrassevents.vercel.app in a **private window** (no extensions, not signed in to anything). The page loads with content and asks for no login or sign-up.
- [ ] The curtain intro does not block anything: press **Skip intro** once to confirm it works, and confirm the page is readable underneath.
- [ ] Open each page from the top navigation in the private window: Home, Green Room, Season, Needs you, Mail Room, Insights, Ask, How it works, Trust, API, and the sample show at `/demo`. None shows an error or a blank page.
- [ ] Open the site on a phone (or a 375 px wide window): no sideways scrolling, buttons usable.
- [ ] The browser console shows no red errors on the home page and the Green Room (DevTools, Console).
- [ ] A nonsense address such as `/nope` shows the custom not-found page, not a stack trace.
- [ ] `curl -sS https://basilandbrassevents.vercel.app/api/health` returns JSON with `"ok": true`, `"db": true`, and a `commit`.

## 2. Case tests pass (20)

- [ ] `BASE_URL=https://basilandbrassevents.vercel.app npx tsx scripts/grader-sim.ts` prints a PASS/FAIL table with no FAIL and exits 0 (`echo $?` prints `0`). It uses sandbox runs and real waiting, so allow several minutes. (The base address is an environment variable; passing it as an argument is not supported.)
- [ ] Run it a second time, with `--concurrency 8`, to check that parallel uploads and a reused `EV-01` do not collide.
- [ ] Upload `public/BasilBrass_Input_Template.xlsx` through the Green Room and by API (`curl -sS -X POST "$BASE/api/events?mail_mode=sandbox" -F "file=@public/BasilBrass_Input_Template.xlsx"`). Both return a run. Post replies with `POST /api/events/<runId>/replies`, wait for the window to close, and confirm `GET /api/events/<runId>/final` returns a closed result.
- [ ] Reminders: with a short gap, a silent guest has exactly two `REMINDER` messages in `GET /api/events/<runId>/messages`, never three.
- [ ] A guest who declines gets no further message of any kind.
- [ ] "Maybe" gets exactly one `CLARIFY`; a second unclear answer ends as `DECLINED | 0`.
- [ ] Optional, for real mail: `npx tsx --env-file=.env.local scripts/live-e2e.ts https://basilandbrassevents.vercel.app` (about six minutes, uses the project mailbox) and compare the received Final headcount with the scripted expectation.

## 2b. Beyond the brief: the five added features (not rubric lines, but visible to a marker)

- [ ] **RSVP link present in a real invitation.** Upload the template in sandbox mode on the live site, open the first email in the Mail Room: it contains the line "Prefer a form? Answer in under a minute" and a link beginning `https://basilandbrassevents.vercel.app/rsvp/`. If the line is missing, `APP_URL` or the signing secret (`RSVP_SECRET`, or `CRON_SECRET` as the fallback) is not set on Vercel. The reminder and the clarifying email carry the link too; the confirmed, waitlist, final and escalation emails do not.
- [ ] The link opens in a private window (no login), shows only that guest's name and the event, and `GET /api/rsvp/<token>` with one character of the token changed returns the same plain 404 as a random string.
- [ ] A form answer behaves like an email reply: answering "Not sure yet" produces exactly one `CLARIFY` message for that guest and no more; answering "No" produces no further email to that guest; after the window closes the page says the window is closed and the answer is not counted.
- [ ] **Event details.** Upload `public/BasilBrass_Input_Template_with_details.xlsx`: it validates with no errors; the invitation shows a "When and where" card; the RSVP page shows the date, venue and dress code. Upload `public/BasilBrass_Input_Template.xlsx` (no details): it still validates and the emails have no "When and where" card. A bad optional value (for example `event_date_time` of `not a date`) gives a warning, never an error.
- [ ] **Calendar invite on CONFIRMED only.** For an event with a date, the `CONFIRMED` message in the Mail Room ends with the line `[attachment: invite.ics]`, and no other kind (invitation, reminder, waitlist, final) has it. `curl -sS $BASE/api/rsvp/<token>/calendar` returns text starting `BEGIN:VCALENDAR` and containing no email address. For an event with no date the same URL is a 404.
- [ ] **Check-in.** `POST /api/events/<id>/checkin` on an event that is still open returns 409 (check-in opens once the window has closed). On a closed event it works for an attending guest, refuses a guest who is not attending (409) and a count above the party's seats (422), and the Total headcount in the Final headcount email is unchanged afterwards. No new message appears in the Mail Room.
- [ ] **Share link shows no emails.** Create a link (`POST /api/events/<id>/share`, or the Share with your client panel). Open it in a private window: first names and seat status only. Then `curl -sS "$BASE/api/view/<token>" | grep -c "@"` prints `0`, and the JSON contains no roster guest ids (such as `G001`), no `host_email`, no message text. A token with one character changed is a 404. An RSVP link's token does not open `/view/`.
- [ ] **Needs you.** `/needs-you` loads signed out; `GET /api/attention` returns `"ok": true`. It lists items for a live event with a silent VIP, and nothing sends an email or changes a run from that page.
- [ ] **Allergy flags.** In the Caterer brief for an event with a nut or shellfish allergy among the seated guests, the allergy section lists those parties, separate from the dietary counts.
- [ ] Optional: `npm run e2e:live` (Playwright against the deployed site) passes, or note which specs you did not run.

## 3. Output as expected (15)

- [ ] The Final headcount email subject is exactly `[EV-XX] Final headcount`; the body is one line per guest in the form `G001 | ATTENDING | 2` in roster order, a blank line, `Total headcount: N`, a blank line, `Dietary requirements:` and one `label: count` line each (or `none`).
- [ ] The number after `ATTENDING` is seats (guest plus plus-ones); DECLINED, WAITLISTED and NO_REPLY print 0.
- [ ] `Total headcount` never exceeds venue capacity, and equals the sum of the ATTENDING seats.
- [ ] Over capacity: VIPs are seated before others, the rest in reply order, and the guests who do not fit are WAITLISTED and received the waitlist notice.
- [ ] A silent VIP appears as `NO_REPLY | 0` and the host received a separate email with subject `[EV-XX] ESCALATION [G00x]`.
- [ ] Exactly one Final headcount per run in the Mail Room (kind `FINAL_HEADCOUNT`). A late reply after close changes nothing.
- [ ] Every email subject, to guests and to the host, starts with `[EV-XX]`.
- [ ] The only recipients in any run are the host and that run's guests; there is no caterer address anywhere.

## 4. Exceptions as expected (15)

Each of these must show a specific message, return HTTP 422 (or 415 / 413 where noted), send nothing to guests, and leave the app running. Use `POST /api/validate` and the Green Room.

- [ ] Not an `.xlsx` (a PDF, a renamed text file): 415 and a clear message.
- [ ] Empty file: 400 or 422 with a clear message. File over 2 MB: 413.
- [ ] Missing `Guests` sheet, missing `Event` sheet: the message names the sheet and lists the sheets found.
- [ ] Empty guest list.
- [ ] A guest with no email, and a guest with an invalid email: row, guest id and what is wrong.
- [ ] An event with no host email, and an invalid host email.
- [ ] Missing `event_id` or `event_name`; a missing column is named.
- [ ] `venue_capacity`, `reminder_gap_minutes`, `rsvp_window_minutes` zero, negative, text or blank: field and value named.
- [ ] Duplicate guest ids; a bad `vip` value; more than one event row.
- [ ] All problems of one file are reported in one response, not one at a time.
- [ ] With a valid host address in a bad file, the host receives the roster-problem email (`[EV-XX] Roster could not be processed`) and no guest receives anything (check `GET /api/events/<id>/messages` has no outbound guest mail, or that no run was created).
- [ ] Warnings (duplicate emails, gap longer than the window, roster larger than capacity) do not stop the run and are shown.
- [ ] The simulator's exception table all PASS (section 2).

## 5. Demo video (20)

- [ ] Followed `docs/DEMO-SCRIPT.md`: 5 to 6 minutes, your own voice, audio clear.
- [ ] Shows: the link opening signed out; a roster upload; the invalid-file exception; event details and the guest's RSVP link and form (including "Not sure yet" and its one clarifying email); the stage filling as replies arrive; a maybe with its one clarifying email; plus-ones; the over-capacity waitlist with VIP priority; the silent VIP escalation; the final email in the exact format; the Mail Room; allergy flags in the caterer brief; check-in on the night; the read-only client view; the Needs-you inbox; the API and the simulator; GitHub and Vercel showing the same commit.
- [ ] The motion and diagrams TODO in `docs/DEMO-SCRIPT.md` has been resolved and removed.
- [ ] Uploaded to a host where **anyone with the link** can watch without signing in.
- [ ] Opened the video link in a private window and played the beginning, the middle and the end.
- [ ] The link is in the submission form exactly as copied from that private window.

## 6. GitHub repository (10)

- [ ] The repository is **public**: open https://github.com/siddhantbassi-commits/basilandbrassevents in a private window and see the code without signing in.
- [ ] The README renders: the live URL, the problem and result, the diagram, the rule-to-enforcement table, the quickstart, run-locally and test instructions, limits and assumptions.
- [ ] `docs/` contains ARCHITECTURE.md, COMPONENTS-MAP.md, `Components-Map.pdf`, `Components-Map.svg`, DEMO-SCRIPT.md, TESTING.md, ENVIRONMENT.md, API.md, CONTRACTS.md and this checklist. The Components Map PDF opens and is one A3 page.
- [ ] `LICENSE` is present (MIT, Siddhant Bassi).
- [ ] No secrets: CI's secret scan is green; search the repository for `AIza`, `SMTP_APP_PASSWORD=`, `postgres://` and confirm nothing real appears; `.env.local` is not in the file list.
- [ ] The commit history reads sensibly and the latest commit is the one deployed.
- [ ] `docs/COMPONENTS-MAP.md` and the PDF show the guest web form, the calendar invite, the client view, check-in on the night and the Needs-you inbox.
- [ ] The test counts in the README and `docs/TESTING.md` match a fresh `npm run check` on the final commit (they were taken on 1 December 2026: 1,281 tests in 65 files). Update both if the number has changed.

## 7. Vercel deployment (10)

- [ ] In the Vercel dashboard the project is connected to the GitHub repository and production deploys from `main`.
- [ ] The production deployment is **Ready** and is the latest commit.
- [ ] **The commit shown in the live footer equals the commit shown by `curl -sS https://basilandbrassevents.vercel.app/api/health` (the `commit` field), the commit on the Vercel deployment, and the latest commit on GitHub `main`.** Compare the first seven characters of all four.
- [ ] Environment variables are set on Vercel for production (names in `docs/ENVIRONMENT.md`): at least `DATABASE_URL`, `CRON_SECRET`, `GEMINI_API_KEY`, `SMTP_USER`, `SMTP_APP_PASSWORD`, `MAIL_FROM_NAME` and `APP_URL` (needed for the RSVP link and client link; `RSVP_SECRET` optional). `/api/health` shows `db: true`, `ai: true` and the mail configuration.
- [ ] The scheduler works: the `curtain-call-tick` job exists in Supabase (`select jobname, schedule from cron.job;`) and runs every minute; the GitHub `Worker tick` workflow has a recent green run; the repository has the `CRON_SECRET` and `APP_URL` secrets.
- [ ] `POST /api/worker/tick` without the secret returns 401.

## 8. Clean the live data, last

Do this only after the video is recorded and the simulator has passed, because the demo and the simulator create events.

- [ ] Open `/events` on the live site: it should be empty or hold only what you want a marker to see.
- [ ] Clear the test data in the Supabase SQL editor, signed in as the project owner. The history tables are append-only by trigger, so a plain `delete from runs` is refused. `TRUNCATE` does not fire row triggers and works (checked against the repository's schema on an in-memory Postgres; confirm the result on the real project):

  ```sql
  truncate runs, guests, messages, readings, host_overrides, audit, ai_calls, rate_limits restart identity cascade;
  ```

  Leave the `kv` table alone: it holds the mailbox cursor. This removes every event, so run it only when everything in the database is test data.
- [ ] Reload `/events`: empty. `GET /api/events` returns `"count": 0`.
- [ ] Check `/api/health` is still `ok` and the site still loads in a private window.
- [ ] Do not push again after this step. If you must, repeat section 7's commit comparison.

## 9. Final submission

- [ ] The form has: the live URL, the repository URL, the video URL.
- [ ] You have opened all three links, in a private window, in the last hour.
