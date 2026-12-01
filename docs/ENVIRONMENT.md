# Environment variables

Every variable the code reads, taken from `src/lib/env.ts` and a search of `src/` and `scripts/`. Only names are listed here. Real values live in `.env.local` (never committed; `.gitignore` excludes every `.env*` file except `.env.example`), in the Vercel project settings, and in GitHub Actions secrets. `npm run check` includes no step that needs a secret, and the build never reads one: `getEnv()` reads lazily.

Where each value is set: **local** is `.env.local`, **Vercel** is Project Settings, Environment Variables (production), **GH** is GitHub repository, Settings, Secrets and variables, Actions.

## Application

| Name | Purpose | Secret | Default | Set in |
|---|---|---|---|---|
| `DATABASE_URL` | Postgres connection string (Supabase pooler, Mumbai). Setting it selects Postgres. | Yes | none. Not on Vercel or in production: the app refuses writes with a 503 and `/api/health` says `db: false`. Outside production with no value: an in-memory PGlite database | local, Vercel |
| `ALLOW_EPHEMERAL_DB` | Explicit opt-in to the in-memory database when running a production build locally (`1`, `true`, `yes`, `on`). Ignored on Vercel. | No | off | local only |
| `AUTO_MIGRATE` | Set to `0` to stop the app applying `supabase/migrations/*.sql` when it first connects. | No | migrations applied | local, Vercel (normally unset) |
| `GEMINI_API_KEY` | Google Gemini key used to read guest replies. Without it every reply is read by the deterministic rules reader. | Yes | none (rules fallback) | local, Vercel |
| `GEMINI_MODEL` | Pins one model. Unset means the chain `gemini-3.6-flash`, `gemini-3.5-flash-lite`, `gemini-flash-latest`. | No | the chain | local, Vercel |
| `CRON_SECRET` | Shared secret for `POST /api/worker/tick` (header `x-cron-secret` or `Authorization: Bearer`). Without it the endpoint answers 401 to everyone. Also the fallback signing key for RSVP and client links when `RSVP_SECRET` is unset. | Yes | none | local, Vercel, GH, and inside the Supabase `pg_cron` job (see below) |
| `APP_URL` | Public address of the deployment (for example `https://basilandbrassevents.vercel.app`, no trailing path). It is the base of the personal RSVP link in every guest invitation, reminder and clarifying email (`/rsvp/<token>`) and of the client link (`/view/<token>`), and the GitHub Actions tick posts to it. **Without a usable `http(s)` APP_URL (or without a signing secret) no RSVP link is put in any email.** The client link falls back to the address of the request when APP_URL is unset. | No | none | Vercel, GH (secret or repository variable), local |
| `RSVP_SECRET` | Signs the stateless guest RSVP links and the client-view links (HMAC-SHA256; the two use different labels, so one can never open the other). If unset, the signing key is derived from `CRON_SECRET`; if both are unset the RSVP link and the client link are switched off (no link in emails, `/rsvp/<token>` says online answers are not available, `POST /api/events/:id/share` answers 503). Changing it invalidates every link already sent. | Yes | derived from `CRON_SECRET` | local, Vercel |
| `MAX_ACTIVE_RUNS` | Upper bound on events open at once; uploads beyond it get a refusal. | No | 200 | Vercel (optional) |

## Mail

| Name | Purpose | Secret | Default | Set in |
|---|---|---|---|---|
| `SMTP_USER` | Gmail address that sends and receives. Guest reply addresses are plus-addresses of it (`name+k<code>-<n>@gmail.com`). | No (it is an address, but treat it as private) | none | local, Vercel |
| `SMTP_APP_PASSWORD` | Gmail app password (2-step verification must be on). Spaces are ignored. `node scripts/set-mail-password.mjs` stores it in `.env.local` without echoing it. | Yes | none | local, Vercel |
| `SMTP_HOST` | SMTP server. | No | `smtp.gmail.com` | optional |
| `SMTP_PORT` | SMTP port (465 is implicit TLS). | No | `465` | optional |
| `IMAP_HOST` | IMAP server for reading replies. | No | `imap.gmail.com` | optional |
| `IMAP_PORT` | IMAP port. | No | `993` | optional |
| `IMAP_USER` | Mailbox user for reading. | No | `SMTP_USER` | optional |
| `IMAP_PASSWORD` | Mailbox password for reading. | Yes | `SMTP_APP_PASSWORD` | optional |
| `MAIL_FROM_NAME` | Display name on outgoing mail. | No | `Basil & Brass Events` | local, Vercel |
| `MAIL_MODE` | `sandbox` stores every message in the Mail Room and sends nothing. Anything else means `live`, where addresses on reserved domains (`example.com`, `.org`, `.net`, `.test`, `.invalid`, `localhost`) are still never sent. | No | `live` | local, Vercel |
| `LIVE_MAIL_DAILY_CAP` | Most live emails per UTC day. Beyond it messages stay queued and are retried. | No | `350` | Vercel (optional) |
| `MAIL_KILL_SWITCH` | `1`, `true`, `yes` or `on` leaves all live mail queued. Sandbox mail is unaffected. | No | off | Vercel (optional) |

## Set by the platform or the test runner (do not set by hand)

| Name | Purpose | Set by |
|---|---|---|
| `VERCEL` | Marks a Vercel deployment; makes the in-memory database impossible. | Vercel |
| `VERCEL_GIT_COMMIT_SHA` | The deployed commit. Shown in the site footer and returned by `/api/health` as `commit`. | Vercel |
| `NEXT_PUBLIC_COMMIT_SHA`, `COMMIT_SHA` | Fallbacks for the commit when `VERCEL_GIT_COMMIT_SHA` is absent (local builds). | you, optionally |
| `NODE_ENV` | `production` makes the in-memory database require `ALLOW_EPHEMERAL_DB`. `test` makes engine invariants throw. | Node, Next.js, vitest |
| `VITEST` | Same strict-invariant behaviour under vitest. | vitest |
| `NEXT_TELEMETRY_DISABLED`, `CI` | CI hygiene. | `.github/workflows/ci.yml` |

## Scripts only

| Name | Used by | Purpose | Secret |
|---|---|---|---|
| `BASE_URL` | `scripts/grader-sim.ts` | Address to test. Default `http://localhost:3000`. | No |
| `E2E_BASE_URL` | `playwright.config.ts` (`npm run e2e:live`) | Run the browser tests against a deployed site instead of a local production build. | No |
| `E2E_PORT` | `playwright.config.ts` | Port for the local production server the browser tests start. Default 3400. | No |
| `CRON_SECRET` | `scripts/grader-sim.ts` | Optional. If present in the shell, the simulator also checks that the worker accepts the secret. | Yes |
| `DATABASE_URL_MIGRATE` | `scripts/schedule-tick.mjs` | Direct Supabase connection used once to create the `pg_cron` job. Read from `.env.local`, never printed. | Yes |

## Starting points

Local, nothing external needed (in-memory database, no mail sent, rules reader unless a key is set). Add `APP_URL=http://localhost:3000` and a `CRON_SECRET` (any text) to `.env.local` if you want the RSVP link to appear in sandbox emails on your machine:

```bash
DATABASE_URL= ALLOW_EPHEMERAL_DB=1 MAIL_MODE=sandbox npm run dev
```

`.env.example` lists the names to copy into `.env.local`. For production, the Vercel project needs at least `DATABASE_URL`, `CRON_SECRET`, `GEMINI_API_KEY`, `SMTP_USER`, `SMTP_APP_PASSWORD`, `MAIL_FROM_NAME` and `APP_URL`; set `RSVP_SECRET` too if you want links signed independently of the worker secret. The GitHub repository needs `CRON_SECRET` and `APP_URL` for the safety-net workflow (it skips with a warning when either is missing). The Supabase `pg_cron` job carries the same secret in its request header; it is created by `scripts/schedule-tick.mjs`, which prints no secrets.

## Database migrations

The schema is not an environment variable, but the app needs it. Four migrations exist (`supabase/migrations`): the foundation schema, service support, `20261130000100_checkin.sql` (check-in columns and trigger) and `20261201000100_event_details.sql` (optional when-and-where columns on `runs`). Apply them to a real database with `npm run db:migrate` (reads `DATABASE_URL`) **before** deploying code that needs them. The app also applies pending migrations when it first connects (unless `AUTO_MIGRATE=0`), but do not rely on that for the first request after a deploy: run the migration first.

## Rules

- Never paste a value into a commit, an issue or a chat. CI runs `node scripts/secret-scan.mjs` and fails the build on key-shaped strings, JWTs, database URLs with passwords, and populated `SMTP_APP_PASSWORD` or `GEMINI_API_KEY` assignments.
- Rotate a secret by changing it in Vercel (and GitHub for `CRON_SECRET`), then redeploy.
