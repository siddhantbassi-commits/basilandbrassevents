# Component Map

The one-page map the course asks for: every person, tool and model, at every stage, from the thing that starts the work to the thing that leaves.

- [Components-Map.pdf](Components-Map.pdf): A3 landscape, one page, for printing and the submission.
- [Components-Map.svg](Components-Map.svg): the same drawing as vector text.
- [images/Components-Map.png](images/Components-Map.png): a preview of the PDF.

![Component Map](images/Components-Map.png)

## How the grid works

**Six stage columns**, left to right:

| Stage | Meaning here |
|---|---|
| Trigger | What starts the work: the host uploads a roster, the clock ticks, a guest replies |
| Input | What arrives: the Excel file, the free-text reply, the tick request |
| Context | What the step is given besides its input: the roster and event settings, the guest's reply text, the dietary taxonomy, the prior messages and readings, the rules A1 to A15 |
| Processing | Deterministic code: the same input always gives the same output |
| AI | Reading a reply. The only AI step in the system |
| Output | What leaves: the Final headcount email, the ESCALATION email, notices to guests, the Stage view |

**Eight actor rows**, each with its role written under the name:

| Actor | Role |
|---|---|
| Host | The event host. Uploads the roster, receives the results, owns the calls the system refuses to make |
| Guest | The invitee. Replies in their own words |
| Gmail (SMTP / IMAP) | The shared mailbox. Sends all mail, reads all replies |
| Headcount engine | Pure TypeScript (`src/lib/engine`) plus the service that drives it. Decides who is emailed, seated and counted |
| Supabase Postgres | Stores everything in Mumbai and repeats the key rules as constraints and triggers |
| Gemini | Google's model. Reads one reply at a time. Never decides anything |
| Scheduler | Supabase `pg_cron` every minute, GitHub Actions every five minutes as a safety net |
| Vercel | Hosts the Next.js app and the API (region `bom1`) |

Each box sits in the row of the actor that does the step and the column of the stage it belongs to. A column can hold several boxes for one actor when the actor does several steps there (the engine's Processing column has five).

## The three flows (numbered arrows)

1. **Roster upload** (red). The host uploads an `.xlsx` (or clicks Close now). The file reaches the engine's intake, goes through *Parse + validate roster* (all problems in one pass), and on success the planner issues the first emails. On failure (dashed red) the only output is the roster-problem notice, to the host, and nothing is sent to guests.
2. **Scheduler tick** (green). Every minute `pg_cron` calls `POST /api/worker/tick` on Vercel with the shared secret; any page or API read on Vercel does the same work lazily. The service layer takes the run lease and hands the engine's planner the moment: reminders, clarifications, window close.
3. **Guest reply** (gold). The guest replies by email. The IMAP poll on each tick finds the mailbox message, the plus-address token matches it to the run and guest, and intake accepts it. *Clean the reply* strips quoted text and flags auto-replies and injection attempts; Gemini reads the cleaned text; *Rules cross-check* compares the model with a deterministic reader (disagreement means unclear); the *state machine* decides what happens next; *Seating + counting* applies the capacity rules. Everything that leaves passes the *Recipient guard* (host or the run's guests only) and goes out through Gmail to the guest and, at close, to the host.

At the right edge, the host reads the Final headcount and ESCALATION emails and watches the Stage view, which is rendered from the frozen outcome stored in Supabase.

## Processing is separate from AI

The two columns are shaded and ruled differently on purpose. Everything in **Processing** is code: parsing, validation, reply cleaning, the rules cross-check, the state machine, seating and counting, the database guards, the service layer. The **AI** column holds one box: Gemini reading a reply into intent, extra seats, dietary list and confidence. The engine's AI cell is deliberately labelled "NO AI HERE". The model's output re-enters the system as data in the *Rules cross-check* step, where it is validated, clamped and checked against the rules reader before the state machine sees it. If Gemini is down, that step is answered by the rules reader alone.

## Context sources

| Source | Where it appears on the map |
|---|---|
| Roster and event settings | Supabase "Context of record" (frozen at upload), loaded into the engine's "Context the engine reads" |
| The guest's reply text | Gemini "Context sent": this one reply only, as untrusted delimited data |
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
