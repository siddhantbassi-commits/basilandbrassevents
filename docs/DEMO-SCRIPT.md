# Demo video script

A narration script for the demo video, to be recorded in your own voice. Target length **5:15 to 5:45** (the brief for the video is 5 to 6 minutes; the demo-video line is worth 20 marks, so every scene below exists to show a rubric point or a feature that sets this build apart). Speak plainly and a little slower than feels natural. First person, no selling: say what it does and show it.

## Silent captioned demo video (recorded by script)

Besides the narrated walk-through below, `scripts/record-demo.ts` records a silent, captioned tour of the live site (sandbox mail, example.com guests) in one pass: a bad file, the real roster with event details, the stage filling as replies arrive, the guest web page, the silent VIP, the one Final headcount email, the Mail Room, the caterer brief, check-in, the client view, Needs you, Insights, the map, Ask and Trust, then an end card with the live URL and the GitHub repository. The frames are saved to `docs/demo/_rec-frames` and `docs/demo/_rec.json` (both git-ignored); `scripts/frames-to-mp4.ts` turns them into 1080p H.264 MP4s (about 107 s full tour, about 63 s short cut). Research notes are in `docs/demo/RESEARCH-NOTES.md`. After any recording run on the live site, truncate the demo data and reset the mailbox (see `docs/SUBMISSION-CHECKLIST.md`).

Reference numbers used below: the sample show is `EV-DEMO`, 40 guests (5 VIPs), 36 seats, a 15-minute reminder gap and a 45-minute window that plays at 60x, so it closes about 45 seconds after you press the button. Its guest replies are scripted in `src/lib/demo/script.ts` (G017 is the VIP who never answers; G018 has a nut allergy, G037 a shellfish allergy). The details template `public/BasilBrass_Input_Template_with_details.xlsx` has one guest (G001, Neha Joshi), event `EV-01`, 60 seats, a 45-minute window, and a date, venue, address, dress code and note.

Pages used, verified to exist in `src/app` when this was updated: `/`, `/green-room`, `/events`, `/events/<id>` (tabs: Stage, Check-in, Guests, Mail room, Run of show, Caterer brief, What-if), `/needs-you`, `/mail`, `/insights`, `/ask`, `/how-it-works`, `/trust`, `/api-docs`, `/demo`, `/rsvp/<token>`, `/view/<token>`. If a page looks different or is missing on the day, skip that scene or use the fallback at the end rather than improvising.

> **TODO (lead, to finalise):** the motion kit and animated diagrams (`src/components/motion`, `src/components/diagrams`) were still being finished when this was written. Decide whether to add a 10 to 15 second beat on the animated explainers on `/how-it-works` (and `/trust`) and add it to the scene table, trimming scene 11 or 3 to keep the total under 6 minutes. Until then the script does not depend on them.

## Pre-recording checklist

- [ ] **Clean state.** The live database holds no leftover test events (see `docs/SUBMISSION-CHECKLIST.md`). The demo must be the only thing on `/events` apart from what you create on camera.
- [ ] **RSVP link is live.** Send the details template once in sandbox (scene 3) in a rehearsal and open its first email in the Mail Room: it must contain the line "Prefer a form? Answer in under a minute" with a link. If it does not, `APP_URL` or the signing secret is missing on Vercel; fix that before recording, or drop scene 4 and use the fallback below.
- [ ] **Private window.** Record in a fresh private or incognito window with no extensions and no saved logins, so the link visibly opens signed out. Close other windows. Have a second private window ready for the client view (scene 8).
- [ ] **Screen.** 1920 x 1080 display, browser zoom 100 percent, one window, bookmarks bar hidden. Set the terminal font large (at least 18 pt) and a plain prompt.
- [ ] **Notifications off.** Turn on Do Not Disturb; quit Mail, Messages, Slack and calendar alerts; hide the Dock if it pops up.
- [ ] **Audio.** Use the same microphone for the whole take, record 20 seconds and play it back, check the level and the room noise.
- [ ] **Files ready** in one folder you can drag from: `BasilBrass_Input_Template_with_details.xlsx` (from `public/`) and a deliberately broken `bad-roster.xlsx` (the template with the `host_email` cell cleared and one guest's email deleted, so it shows two problems).
- [ ] **Terminal ready** in the repo folder with `export BASE=https://basilandbrassevents.vercel.app`. Run `npx tsx scripts/grader-sim.ts --only health` once so everything is cached.
- [ ] **Tabs ready**, in this order: the live site, the GitHub repo (https://github.com/siddhantbassi-commits/basilandbrassevents), the Vercel dashboard for the project, the terminal. Say nothing about passwords.
- [ ] **Timing rehearsal.** Do one full dry run with a stopwatch. Scene 5 (the sample show) is fixed at about 50 seconds by the demo clock; the others flex.
- [ ] **Optional proof.** Keep the Gmail inbox of the project mailbox on a tab only if it already shows the real Final headcount from the live end-to-end run; otherwise leave it out.

## Scenes

| # | Time | Scene | Shows |
|---|---|---|---|
| 1 | 0:00 to 0:20 | Introduction | context |
| 2 | 0:20 to 0:40 | The link opens, signed out | Link opens |
| 3 | 0:40 to 1:20 | Upload: a bad file, then a roster with event details | Exceptions, Output, event details |
| 4 | 1:20 to 2:05 | The guest's side: the RSVP link, the form, "Not sure yet" | guest RSVP link, calendar invite |
| 5 | 2:05 to 3:20 | The sample show: the stage fills | Case tests, Output |
| 6 | 3:20 to 3:50 | The final emails, the Mail Room, allergy flags | Output (exact format), allergies |
| 7 | 3:50 to 4:10 | On the night: check-in | check-in |
| 8 | 4:10 to 4:30 | Sharing the room with a client | client view |
| 9 | 4:30 to 4:40 | The Needs-you inbox | Needs you |
| 10 | 4:40 to 5:05 | The API and the grader simulator | Case tests, Exceptions |
| 11 | 5:05 to 5:30 | GitHub and Vercel show the same commit | GitHub, Vercel |

### Scene 1: Introduction (0:00 to 0:20)

**On screen:** the home page, after the curtain opens (press Skip if it is slow).

**Say:** "I'm Siddhant. This is Basil and Brass Events: an RSVP and headcount desk for an events agency in Pune. In the brief, the final headcount was wrong for about one event in three, and each time the caterer over-ordered. You upload one Excel guest list. The system emails every guest, chases the silent ones, reads their replies, seats people against the venue capacity, and sends the host one final headcount. One idea runs through it: Gemini reads, code decides."

### Scene 2: The link opens, signed out (0:20 to 0:40)

**On screen:** point at the address bar of the private window: `basilandbrassevents.vercel.app`. Scroll the home page a little, then to the footer and point at the commit hash. Do not click anything yet.

**Say:** "This is the live link, in a private window, so there is no login and nothing remembered. There is no sign-up anywhere, because the marker needs to open it. The footer shows the commit this is running; I'll match it to GitHub at the end."

**Show:** the page loaded with content, no login wall, the commit in the footer.

### Scene 3: Upload, a bad file and then a roster with event details (0:40 to 1:20)

**On screen:** open **Green Room** (`/green-room`).

1. Drag `bad-roster.xlsx` onto the ticket. The problems panel lists them by sheet, row and column. Read one aloud.
   **Say:** "First, a bad file: no host email, and a guest with no email. The system checks before it sends anything and tells me every problem at once, with the sheet, row and column. Nothing has gone to any guest."
2. Click **Choose a different file** and pick `BasilBrass_Input_Template_with_details.xlsx`. The ready panel appears. Point at the **Mail mode** choice, choose **Sandbox**, and press **Send invitations**.
   **Say:** "Now a roster in the brief's format, plus optional columns: the date, the venue, the dress code. Those are optional; a bad value is only a warning, so the brief's own file still works. I'll send it in sandbox mode, so every email stays inside the system."

**Show:** the invalid-file exception handled cleanly, then a valid roster accepted and sent. The event opens (if not, open it from Season).

### Scene 4: The guest's side: RSVP link, form, "Not sure yet" (1:20 to 2:05)

**On screen:** on the event page open the **Mail room** tab. Open the invitation email: its subject starts with `[EV-01]`; point at the numbered questions, the **When and where** card and the line "Prefer a form? Answer in under a minute". Open the link (click it if the Mail room renders it as a link, otherwise copy it from the email text into a new tab): it opens the guest's own page `/rsvp/<token>`. Show the details block with the calendar button. Choose **Not sure yet** and press **Send my answer**. Back in the Mail room tab, refresh: a second email, `One quick question about your RSVP`, has been queued to that guest.

**Say:** "Every guest email carries a personal link, so a guest can answer on a page instead of writing back. It shows the event, when and where, and a calendar download. I'll say 'not sure yet'. The form answer goes through exactly the same pipeline as an email reply, so the rules still hold: the guest gets the one clarifying email, and only one. Here it is. If they still can't say, they count as not attending. The confirmation email, when it comes, carries a calendar invite."

**Show:** the link inside a real invitation, the personal page, the one clarifying email.

### Scene 5: The sample show, the stage fills (2:05 to 3:20)

**On screen:** open **Sample show** (`/demo`), press **Run a sample show**. It builds a 40-guest roster, uploads it in sandbox mode on a 60x clock and takes you to the event page (if it stays on the page, open the event from `/events`). Keep the Stage in view. The window plays for about 45 seconds. Narrate over it; the notes below follow the order the scripted replies arrive.

**Say, as it happens:**

- Opening (first 5 seconds): "Forty invented guests, five of them VIPs, for a room of 36 seats. A minute of event time passes every second."
- A plain yes, then the VIP with a plus-one: "Each chair is one seat. Here a VIP says she's bringing her husband and they're both vegetarian: two seats, two dietary chips."
- The **maybe**: "This guest said maybe. The system doesn't guess. It sends exactly one clarifying email. If the answer is still unclear after that, the guest counts as not attending."
- The Hinglish reply and the opt-out: "This one is written in Hinglish and it's read correctly. This one says stop emailing me: never emailed again. The database refuses to send them anything, even if the code tried."
- Plus-ones and reminders: "'Me and two colleagues': three seats. Silent guests got a reminder at minute 15 and at most one more at minute 30. Never a third."
- The waitlist (last 10 seconds): "More people want to come than there are seats. VIPs get their seats first, then everyone else in the order they replied. Whoever doesn't fit goes to the wings, in queue order, and is told clearly they're on the waitlist."
- The silent VIP: "This VIP never replied. They will not be counted."

**Optional, if there is time:** open "Why this number" on one guest: their own words on one side, what was understood on the other, and the rule that decided it.

**Show:** the stage filling as replies arrive, a maybe being clarified, plus-ones, the waitlist with VIP priority, the silent VIP.

### Scene 6: The final emails, the Mail Room, allergy flags (3:20 to 3:50)

**On screen:** the **Mail room** tab. Open `[EV-DEMO] Final headcount`, then `[EV-DEMO] ESCALATION [G017]`. Then the **Caterer brief** tab and point at the allergy section.

**Say:** "When the window closes the host gets exactly one email, subject Final headcount: one line per guest, the total including plus-ones, then each dietary requirement. The silent VIP gets a separate email, subject ESCALATION, and is not in the headcount. Guests are told whether they're confirmed or waitlisted. The system only ever emails guests and the host; there is no caterer address anywhere in it. The host sends the caterer brief themselves, and in that brief allergies are singled out, because a nut allergy is not a preference."

**Show:** the exact format (`G001 | ATTENDING | 2` style lines, `Total headcount: N`, `Dietary requirements:`), the ESCALATION email, `[EV-DEMO]` at the start of every subject, the allergy list in the caterer brief.

### Scene 7: On the night, check-in (3:50 to 4:10)

**On screen:** the **Check-in** tab of the closed sample event. Press **All here** for two or three parties and step one party's count down by one. Switch to the **Stage** tab: the arrived guests glow.

**Say:** "On the night the host checks people in as they arrive. It only counts people through the door: it never changes the headcount or sends an email, and the database refuses it until the window has closed, or for anyone who isn't attending."

**Show:** the arrived count, the glow on the Stage.

### Scene 8: Sharing the room with a client (4:10 to 4:30)

**On screen:** in the host controls on the event page, find **Share with your client** and press **Create client link**, then **Copy link**. Paste it into the second private window.

**Say:** "An agency often wants to show its client how the room is filling. This makes a read-only link. No login. It shows first names and seat status. It has no email addresses and no messages, because it's built from an allow-list of fields, not by hiding things."

**Show:** the read-only room, first names only ("Meera I."), no host navigation.

### Scene 9: The Needs-you inbox (4:30 to 4:40)

**On screen:** open **Needs you** (`/needs-you`) in the first window.

**Say:** "And across all events, one inbox of whatever needs a person: a silent VIP, a bounced address, a stuck send. It only reads. It can't change anything."

**Show:** the ranked list (a closed sample event shows the waitlist; while a window is open it would show the silent VIP).

### Scene 10: The API and the grader simulator (4:40 to 5:05)

**On screen:** the terminal.

```bash
curl -sS "$BASE/api/events/EV-DEMO/final"
BASE_URL=https://basilandbrassevents.vercel.app npx tsx scripts/grader-sim.ts --only exceptions
```

**Say:** "Everything on screen is also a plain API. This is the same final headcount as JSON. And this is a simulator I wrote that behaves like an automated marker: it uploads rosters, waits for the windows to close, reads the final email and compares it with numbers I worked out by hand, and throws about eighty invalid and odd inputs at the live site. Each one has to produce a clear message and no email to any guest."

Let the PASS table scroll to the end and pause on the totals line. If the run is long, cut to a recording of the full run you made earlier and say so.

**Show:** API JSON, the simulator PASS table.

### Scene 11: GitHub and Vercel, same commit (5:05 to 5:30)

**On screen:** the GitHub repo tab (public, README visible, point at the latest commit hash), then the Vercel dashboard (production deployment, same hash), then the live `/api/health` showing the same `commit`.

**Say:** "The code is in a public GitHub repository with the README, the architecture, the component map and the tests. Vercel deploys production from the main branch of that repository. Here's the latest commit on GitHub, here's the same commit on Vercel, and here's the live health endpoint reporting the same commit. So what you've seen is the code in the repository. Thank you for watching."

**Show:** matching commit hashes on GitHub, Vercel and `/api/health`.

## If something misbehaves live

- **No RSVP link in the email (scene 4).** Fix it before recording (`APP_URL` and a signing secret must be set on Vercel, see `docs/ENVIRONMENT.md`). If it still is not there on the day, skip scene 4, trim the form sentences, and continue from scene 5.
- **The sample show stalls or shows an error.** Stop recording, reload `/demo`, and take it again from scene 5; every attempt leaves an extra event behind, so clear them afterwards. If it fails twice, use the API instead: `curl -sS -X POST "$BASE/api/events?mail_mode=sandbox&clock_speed=60" -F "file=@public/BasilBrass_Input_Template.xlsx"` and narrate the event page as it fills.
- **Check-in or the client link says it is not available.** Check-in needs the window to have closed (wait for the Stage to show the final headcount). The client link needs the signing secret (`RSVP_SECRET` or `CRON_SECRET`) on the server; if it answers 503, skip scene 8.
- **Gemini is slow or down.** This is a feature to show, not hide: say "if Gemini is unavailable, a rules-based reader answers and anything doubtful becomes a clarifying email." The reading's source is shown in "Why this number".
- **The curtain intro is slow.** Press Skip; the page underneath is already loaded.
- **A scene runs long.** Cut scene 9, the Hinglish line and the what-if first; keep the bad file, the RSVP form, the maybe, the waitlist, the final email, the simulator and the commit match.
- **The simulator is slow.** Show only `--only health` live and cut to a pre-recorded full run, saying that you did.
- **You flub a line.** Pause two seconds, repeat the sentence from the start, and cut the gap in editing. Do not restart the whole take.
- **Last resort.** Record each scene separately and join them; the scene table above is the cut list.

## After recording

Upload to a host where "anyone with the link" can watch without signing in, open the link in a private window and play the first ten seconds, then put the link in the submission form. Tick the video items in `docs/SUBMISSION-CHECKLIST.md`.
