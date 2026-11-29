# Demo video script

A narration script for the demo video, to be recorded in your own voice. Target length **4:30 to 5:00** (the rubric line is 20 marks, so every scene below exists to show a rubric point). Speak plainly and a little slower than feels natural. First person, no selling: say what it does and show it.

Reference numbers used below: the sample show is `EV-DEMO`, 40 guests (5 VIPs), 36 seats, a 15-minute reminder gap and a 45-minute window that plays at 60x, so it closes about 45 seconds after you press the button. Guest replies are scripted in `src/lib/demo/script.ts`.

Pages used, verified to exist in `src/app` when this was written: `/`, `/green-room`, `/events`, `/events/<id>`, `/demo`, `/mail`, `/insights`, `/ask`, `/how-it-works`, `/trust`, `/api-docs`. If a page looks different or is missing on the day, skip that scene or use the fallback at the end rather than improvising.

## Pre-recording checklist

- [ ] **Clean state.** The live database holds no leftover test events (see `docs/SUBMISSION-CHECKLIST.md`). The demo must be the only event on `/events`.
- [ ] **Private window.** Record in a fresh private or incognito window with no extensions and no saved logins, so the link visibly opens signed out. Close other windows.
- [ ] **Screen.** 1920 x 1080 display, browser zoom 100 percent, one window, bookmarks bar hidden. Set the terminal font large (at least 18 pt) and a plain prompt.
- [ ] **Notifications off.** Turn on Do Not Disturb; quit Mail, Messages, Slack and calendar alerts; hide the Dock if it pops up.
- [ ] **Audio.** Use the same microphone for the whole take, record 20 seconds and play it back, check the level and the room noise. Close the window and fan noise sources.
- [ ] **Files ready** in one folder you can drag from: `BasilBrass_Input_Template.xlsx` (from `public/`) and a deliberately broken `bad-roster.xlsx` (the template with the `host_email` cell cleared and one guest's email deleted, so it shows two problems).
- [ ] **Terminal ready** in the repo folder with `export BASE=https://basilandbrassevents.vercel.app`. Run `npx tsx scripts/grader-sim.ts --only health` once so everything is cached.
- [ ] **Tabs ready**, in this order: the live site, the GitHub repo (https://github.com/siddhantbassi-commits/basilandbrassevents), the Vercel dashboard for the project, the terminal. Be signed in to GitHub and Vercel in a separate normal window if you need them, and say nothing about passwords.
- [ ] **Timing rehearsal.** Do one full dry run with a stopwatch. The Stage scene (scene 4) is fixed at about 50 seconds by the demo clock; the other scenes flex.
- [ ] **Optional proof.** Keep the Gmail inbox of the project mailbox on a tab only if it already shows the real Final headcount from the live end-to-end run; otherwise leave it out.

## Scenes

| # | Time | Scene | Rubric point |
|---|---|---|---|
| 1 | 0:00 to 0:25 | Introduction | context |
| 2 | 0:25 to 0:50 | The link opens, signed out | Link opens |
| 3 | 0:50 to 1:35 | Upload: a bad file, then a good one | Exceptions, Output |
| 4 | 1:35 to 3:05 | The sample show: the stage fills | Case tests, Output |
| 5 | 3:05 to 3:45 | The final emails and the Mail Room | Output (exact format) |
| 6 | 3:45 to 4:20 | The API and the grader simulator | Case tests, Exceptions |
| 7 | 4:20 to 4:50 | GitHub and Vercel show the same commit | GitHub, Vercel |

### Scene 1: Introduction (0:00 to 0:25)

**On screen:** the home page, after the curtain opens (press Skip if it is slow).

**Say:** "I'm Siddhant. This is Basil and Brass Events: an RSVP and headcount desk for an events agency in Pune. In the brief, the final headcount was wrong for about one event in three, and each time the caterer over-ordered. You upload one Excel guest list. The system emails every guest, chases the silent ones, reads their replies, seats people against the venue capacity, and sends the host one final headcount. One idea runs through it: Gemini reads, code decides. The model understands what a guest wrote. A plain program decides who gets a seat."

### Scene 2: The link opens, signed out (0:25 to 0:50)

**On screen:** point at the address bar of the private window: `basilandbrassevents.vercel.app`. Scroll the home page a little. Scroll to the footer and point at the commit hash. Do not click anything yet.

**Say:** "This is the live link, in a private window, so there is no login and nothing remembered. There is no sign-up anywhere, because the marker needs to open it. The footer shows the commit this is running; I'll match it to GitHub at the end."

**Show:** the page loaded with content, no login wall, the commit in the footer.

### Scene 3: Upload, a bad file and then a good one (0:50 to 1:35)

**On screen:** open **Green Room** (`/green-room`).

1. Drag `bad-roster.xlsx` onto the ticket. The problems panel lists them by sheet, row and column. Read one aloud.
   **Say:** "First, a bad file: no host email, and a guest with no email. The system checks before it sends anything, and tells me every problem at once, with the sheet, row and column. Nothing has gone to any guest. In the real flow, the host also gets an email saying what is wrong."
2. Click **Choose a different file** and pick `BasilBrass_Input_Template.xlsx`. The ready panel appears. Point at the **Mail mode** choice (Sandbox) and at the **Send invitations** button, but do not press it.
   **Say:** "Now the template from the brief. It passes, and I see how many guests it found. Sandbox mode keeps every email inside the system so I can show you a whole event safely. I'll use the built-in sample show so you can see the full window play out."

**Show:** the invalid-file exception handled cleanly, then a valid roster accepted.

### Scene 4: The sample show, the stage fills (1:35 to 3:05)

**On screen:** open **Sample show** (`/demo`), press **Run a sample show**. It builds a 40-guest roster, uploads it in sandbox mode on a 60x clock and takes you to the event page (if it stays on the page, open the event from `/events`). Keep the Stage in view. The window plays for about 45 seconds. Narrate over it; the notes below follow the order the scripted replies arrive.

**Say, as it happens:**

- Opening (first 5 seconds): "Forty invented guests, five of them VIPs, for a room of 36 seats. Every guest got one email with three questions: are you coming, are you bringing anyone, any dietary needs. A minute of event time passes every second."
- A plain yes, then the VIP with a plus-one: "Each chair is one seat of capacity. Here a VIP says she's bringing her husband and they're both vegetarian: two seats, two dietary chips."
- The **maybe**: "This guest said maybe. The system doesn't guess. It sends exactly one clarifying email. If the answer is still unclear after that, the guest counts as not attending."
- The Hinglish reply and the opt-out: "This one is written in Hinglish and it's read correctly. This one says stop emailing me: recorded, and never emailed again. The database refuses to send them anything, even if the code tried."
- The out-of-office: "An automatic out-of-office reply isn't a reply, so it doesn't count."
- Plus-ones: "Someone writes 'me and two colleagues': three seats. 'Bringing the family' with no number gets one clarifying question, and the answer comes back: four."
- Reminders: "Guests who stayed silent got a reminder at minute 15, and at most one more at minute 30. Never a third."
- The waitlist (last 10 seconds): "The room is filling. When more people want to come than there are seats, VIPs get their seats first, then everyone else in the order they replied. Whoever doesn't fit goes to the wings, in queue order, and is told clearly they're on the waitlist. A party is never split."
- One VIP never answers: "This VIP never replied. Their seat is held, but they will not be counted."

**Then, once it has closed (about 20 seconds extra):** hover or click a VIP guest card and open "Why this number" for one guest.
**Say:** "For any guest I can open why: their own words on one side, what was understood on the other, and the rule that decided it. If I want to see VIP priority, I can drag the capacity in the what-if (if present) and watch ordinary guests move to the waitlist first."

**Show:** the stage filling as replies arrive, a maybe being clarified, plus-ones, the waitlist with VIP priority, the silent VIP.

### Scene 5: The final emails and the Mail Room (3:05 to 3:45)

**On screen:** open the **Mail Room** for this event (the Mail Room tab on the event page, or `/mail`). Filter to the host's mail if there is a filter. Open the email whose subject is `[EV-DEMO] Final headcount`, then the `[EV-DEMO] ESCALATION [G017]` email.

**Say:** "When the window closes the host gets exactly one email, subject Final headcount, one line per guest, then the total headcount including plus-ones, then a count of each dietary requirement. Every subject starts with the event ID. The silent VIP gets a separate email to the host, subject ESCALATION. The VIP is not in the headcount, and the host hears about it straight away. Guests are told whether they're confirmed or waitlisted. The system only ever emails guests and the host. There is no caterer address anywhere in it; the host sends the caterer brief themselves."

**Show:** the exact format (`G001 | ATTENDING | 2` style lines, `Total headcount: N`, `Dietary requirements:` lines), the ESCALATION email, `[EV-DEMO]` at the start of every subject.

### Scene 6: The API and the grader simulator (3:45 to 4:20)

**On screen:** the terminal.

```bash
curl -sS "$BASE/api/events/EV-DEMO/final"
BASE_URL=https://basilandbrassevents.vercel.app npx tsx scripts/grader-sim.ts --only exceptions
```

**Say:** "Everything the screen shows is also a plain API. This is the same final headcount as JSON, parsed from the real email text. And this is a simulator I wrote that behaves like an automated marker: it uploads rosters, waits for the windows to close, reads the final email and compares it with numbers I worked out by hand, and it throws about eighty invalid and odd inputs at the live site. Each one has to produce a clear message, a 422, and no email to any guest."

Let the PASS table scroll to the end and pause on the totals line. If the run is long, cut to a recording of the full run you made earlier and say so ("this is the full run I did before recording").

**Show:** API JSON, the simulator PASS table.

### Scene 7: GitHub and Vercel, same commit (4:20 to 4:50)

**On screen:** the GitHub repo tab (public, README visible, point at the latest commit hash), then the Vercel dashboard (production deployment, same commit hash), then the live `/api/health` in a tab showing the same `commit`.

**Say:** "The code is in a public GitHub repository, with the README, the architecture, the component map and the tests. Vercel deploys production from the main branch of that repository. Here's the latest commit on GitHub, here's the same commit on the Vercel deployment, and here's the live health endpoint reporting the same commit. So what you've seen is the code in the repository. Thank you for watching."

**Show:** matching commit hashes on GitHub, Vercel and `/api/health`.

## If something misbehaves live

- **The sample show stalls or shows an error.** Say nothing dramatic. Stop recording, reload `/demo`, and take it again from scene 4; every attempt leaves an extra event behind, so clear them afterwards. If it fails twice, use the API instead: upload `BasilBrass_Input_Template.xlsx` with `curl -sS -X POST "$BASE/api/events?mail_mode=sandbox&clock_speed=60" -F "file=@public/BasilBrass_Input_Template.xlsx"` and narrate the event page as it fills.
- **Gemini is slow or down.** This is a feature to show, not hide: say "if Gemini is unavailable, a rules-based reader answers and anything doubtful becomes a clarifying email." The reading's source is shown in "Why this number".
- **The curtain intro is slow.** Press Skip; the page underneath is already loaded.
- **A scene runs long.** Cut the what-if and the Hinglish line first; keep the bad file, the maybe, the waitlist, the final email, the simulator and the commit match.
- **The simulator is slow.** Show only `--only health` live and cut to a pre-recorded full run, saying that you did.
- **You flub a line.** Pause two seconds, repeat the sentence from the start, and cut the gap in editing. Do not restart the whole take.
- **Last resort.** Record each scene separately and join them; the scene table above is the cut list.

## After recording

Upload to a host where "anyone with the link" can watch without signing in, open the link in a private window and play the first ten seconds, then put the link in the submission form. Tick the video items in `docs/SUBMISSION-CHECKLIST.md`.
