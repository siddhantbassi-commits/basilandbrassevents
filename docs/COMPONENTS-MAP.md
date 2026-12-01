# Component Map

The one-page map the course asks for: every person, tool and model, at every stage, from the thing that starts the work to the thing that leaves.

- [Components-Map.pdf](Components-Map.pdf): A3 landscape, one page, for printing and the submission. Redrawn on 1 December 2026 to add the guest web form, the calendar invite, the client view, check-in on the night and the Needs-you inbox.
- [Components-Map.svg](Components-Map.svg): the same drawing as vector text.
- [images/Components-Map.png](images/Components-Map.png): a preview of the PDF.

![Component Map](images/Components-Map.png)

## How the grid works

**Six stage columns**, left to right:

| Stage | Meaning here |
|---|---|
| Trigger | What starts the work: the host uploads a roster, the clock ticks, a guest replies or opens their link, the host checks guests in or shares the room, a client opens the link |
| Input | What arrives: the Excel file, the free-text reply, the web form answer, the door count, the tick request, the signed client link |
| Context | What the step is given besides its input: the roster and event settings, the guest's reply text, the dietary taxonomy, the prior messages and readings, the rules A1 to A15 |
| Processing | Deterministic code: the same input always gives the same output |
| AI | Reading a reply. The only AI step in the system |
| Output | What leaves: the Final headcount email, the ESCALATION email, notices to guests (confirmed ones with a calendar invite), the Stage view, the Needs-you inbox, the client view |

**Nine actor rows**, each with its role written under the name:

| Actor | Role |
|---|---|
| Host | The event host. Uploads the roster, checks guests in on the night, shares the room with a client, owns the calls the system refuses to make |
| Guest | The invitee. Replies by email, or on their own personal web page |
| Gmail (SMTP / IMAP) | The shared mailbox. Sends all mail, reads all replies |
| Headcount engine | Pure TypeScript (`src/lib/engine`) plus the service that drives it. Decides who is emailed, seated, counted and let in |
| Supabase Postgres | Stores everything in Mumbai and repeats the key rules as constraints and triggers |
| Gemini | Google's model. Reads one reply at a time. Never decides anything |
| Scheduler | Supabase `pg_cron` every minute, GitHub Actions every five minutes as a safety net |
| Vercel | Hosts the Next.js app and the API (region `bom1`); runs the service layer, the Needs-you rules and the client-view redaction |
| Client | The agency's client. Watches the room live through a read-only link, with no login |

Each box sits in the row of the actor that does the step and the column of the stage it belongs to. A column can hold several boxes for one actor when the actor does several steps there (the engine's Processing column has six, the host's Trigger column three).

## The six flows (numbered arrows, one colour each)

1. **Roster upload** (red). The host uploads an `.xlsx` (with optional when-and-where columns) or clicks Close now. The file reaches the engine's intake, goes through *Parse + validate roster* (all problems in one pass; the optional details can only ever produce warnings), and on success the planner issues the first emails. On failure (dashed red) the only output is the roster-problem notice, to the host, and nothing is sent to guests.
2. **Scheduler tick** (green). Every minute `pg_cron` calls `POST /api/worker/tick` on Vercel with the shared secret; any page or API read on Vercel does the same work lazily. The service layer takes the run lease and hands the engine's planner the moment: reminders, clarifications, window close.
3. **Guest reply by email** (gold). The IMAP poll on each tick finds the mailbox message, the plus-address token matches it to the run and guest, and intake accepts it. *Clean the reply* strips quoted text and flags auto-replies and injection attempts; Gemini reads the cleaned text; *Rules cross-check* compares the model with a deterministic reader (disagreement means unclear); the *State machine* decides what happens next; *Seating + counting* applies the capacity rules and flags allergies. Everything that leaves passes the *Recipient guard* (host or the run's guests only) and goes out through Gmail to the guest and, at close, to the host. Guest emails carry the RSVP link and a When and where card; the confirmation carries a calendar invite.
4. **Guest web form** (blue). The guest opens their personal link in the invitation, reminder or clarifying email and answers on `/rsvp/<token>`. The same *Clean the reply* box checks the form strictly; the form becomes a structured reading with confidence 1, so it **skips the AI and the cross-check** and enters the state machine exactly where an email answer does. "Not sure yet" triggers the one clarifying email. Every rule therefore holds for the form for the same reason it holds for email.
5. **Check-in on the night** (purple). After the window closes, the host counts people through the door. The door count reaches *Check-in count* in the engine, and the database guard repeats the rule: only a closed run, only a guest who is attending in the frozen outcome, never more than the party's seats. It changes no seating, no headcount and sends no mail; the Stage lights up the arrived guests.
6. **Client view** (teal). The host creates a signed read-only link; the client opens it with no login. Vercel's *Redact for the client view* copies a short allow-list (first name and last initial, status, seats, VIP flag, dietary labels, no emails, no roster ids, no message text) and the page polls it.

In grey, the **Needs-you inbox**: read-only rules on Vercel rank what a person should act on (a silent VIP, a bounced address, a stuck send, an unmatched reply) and show it to the host. Dashed grey arrows on the far right bring the Stage and the inbox back to the host.

## Processing is separate from AI

The two columns are shaded and ruled differently on purpose. Everything in **Processing** is code: parsing, validation, reply and form cleaning, the rules cross-check, the state machine, seating and counting (with allergy flags), the check-in count, the database guards, the service layer, the Needs-you rules and the client-view redaction. The **AI** column holds one box: Gemini reading a reply into intent, extra seats, dietary list and confidence. The engine's AI cell is deliberately labelled "NO AI HERE". The model's output re-enters the system as data in the *Rules cross-check* step, where it is validated, clamped and checked against the rules reader before the state machine sees it. If Gemini is down, that step is answered by the rules reader alone.

## Context sources

| Source | Where it appears on the map |
|---|---|
| Roster and event settings (including the optional date, venue, address, dress code and notes) | Supabase "Context of record" (frozen at upload), loaded into the engine's "Context the engine reads" |
| The guest's reply text | Gemini "Context sent": this one reply only, as untrusted delimited data (a web form answer never goes to Gemini at all) |
| The dietary taxonomy | Gemini "Context sent" (the fixed label list in `src/lib/dietary.ts`) |
| Prior messages and readings | Supabase "Context of record", loaded into the engine's context |
| The rules A1 to A15 | The engine's "Context the engine reads" (`docs/CONTRACTS.md`) |

## The human review gate

The gate is marked with the dashed red box and the **H** badge in the Host row. The system refuses to guess in three places and hands them to a person:

- **The host is told about problems and silent VIPs.** A bad roster produces a notice; a VIP with no reply at close produces an `ESCALATION [G00x]` email, and that VIP is not counted.
- **The host's call on a silent VIP.** Before the window closes the host can count the VIP in with N seats and a reason; the call is stored in `host_overrides` and the audit log and folded in by the state machine (the dashed arrow into the planner).
- **The host sends the caterer brief themselves.** The system never contacts the caterer; there is no caterer address anywhere in it. The legend says so.

## Regenerating the PDF

The SVG is the source. The PDF was produced by embedding it in a one-page HTML file sized `420mm x 297mm` (`@page { size: 420mm 297mm; margin: 0 }`) and printing it with headless Chrome:

```bash
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless --disable-gpu \
  --no-pdf-header-footer --print-to-pdf=docs/Components-Map.pdf file:///path/to/page-embedding-the-svg.html
qlmanage -t -s 2400 -o docs/images docs/Components-Map.pdf     # preview PNG
```

If the system design changes, edit the SVG and print again.
