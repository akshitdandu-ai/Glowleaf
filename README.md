# Glowleaf Creator Outreach Agent

A brand manager uploads an Excel roster. The system emails every invited creator, negotiates fees **within hard limits**,
handles messy replies, escalates what it can't decide, and reports back **once** with every invitation in a final state.

* **Stack:** Next.js (App Router) + TypeScript on Vercel · Supabase Postgres + Drizzle ORM · `exceljs` · `zod` · `vitest`
* **LLM (Anthropic) is used only to *interpret* a reply.** Every decision (state transitions, fee limits, emails) is deterministic code.
* No authentication anywhere: the app loads publicly.

## How it works

```
upload .xlsx ──▶ parse + validate (ALL errors, 422) ──▶ invitation emails at EXACTLY standard_fee
                                   │ fail: nothing to creators, manager gets "Roster validation failed"
reply ──▶ keyword overrides ──▶ LLM classifier (zod-validated, 10s) ──▶ deterministic state machine ──▶ templated emails
            (opt-out, exclusivity,   └─ any failure: keyword/regex fallback                  │
             usage rights, ranges)                                                           ▼
timers (reminder 30 · no-response 60 · deadline 120) ───────────────────────────▶ every invite final ─▶ ONE summary email
```

Invitation states: `INVITED`, `AWAITING_CLARIFICATION`, `COUNTERED` (open) → `CONFIRMED`, `DECLINED`, `NO_RESPONSE`, `ESCALATED` (final).

### Safety properties

* **Fee guardrail.** The outbox writer (`lib/email/outbox.ts`) is the only place an email is created. For every creator-facing email it asserts that
  every declared fee **and every currency amount in the text** is `<= max_fee`. On failure the send is blocked (recorded as `blocked` in the outbox),
  the invitation is `ESCALATED`, the manager is told, and the event is logged in the invitation history and server log.
  The database also has `CHECK (current_offer <= max_fee)` and `CHECK (agreed_fee <= max_fee)`.
* **Hard keyword overrides run before the LLM:** opt-out phrases, exclusivity / usage-rights phrases, fee ranges and several competing fees.
* **Fees are parsed by code** (`12000`, `12,000`, `₹12,000`, `Rs 12000`, `12k`, `1.2L`, `1.2 lakh`). Followers, other-brand offers and durations are ignored
  ("300k followers, another brand offered 20k, need 16k" → ask = 16000).
* **Per-campaign row lock** serialises replies, timers and the summary, and the summary is claimed atomically (`summary_sent_at IS NULL`), so it can never be sent twice.
* All API handlers are wrapped; every error is JSON (`{ ok:false, error, code }`), never an HTML page or stack trace.

## Setup

```bash
npm install
cp .env.example .env.local      # optional locally: with no DATABASE_URL an in-memory PGlite database is used
npm run dev                     # http://localhost:3000
npm test                        # unit + end-to-end tests (embedded Postgres, no network)
npm run seed                    # creates a demo campaign from public/Glowleaf_Input_Template.xlsx
```

### Database: Supabase Postgres (Transaction pooler)

1. Create a Supabase project. In the dashboard click **Connect** and copy the **Transaction pooler** connection string
   (host `aws-0-<region>.pooler.supabase.com`, **port 6543**, user `postgres.<project-ref>`). Put your database password in it.
2. Set it as `DATABASE_URL`. Vercel functions are serverless, so use the pooler string, **not** the direct `:5432` one.
3. Nothing to run by hand: the SQL in [`drizzle/`](drizzle) is applied automatically (idempotently, inside one transaction guarded by an
   advisory lock) on the first request. You can also run it explicitly: `npm run db:migrate`.
   To change the schema: edit `lib/db/schema.ts`, then `npm run db:generate`.

The connection uses `postgres-js` with `prepare: false` (required by the transaction pooler). Row locks and the migration lock are
transaction-scoped, so they work in pooler transaction mode. Supabase's Vercel integration sets `POSTGRES_URL` (also the pooled string); it is used when `DATABASE_URL` is empty.

### Deploy on Vercel

1. Push this repo to GitHub (public) and import it in Vercel (framework: Next.js, production branch: `main`).
2. Add the environment variables below. **Required: `DATABASE_URL`.** Set `TEST_MODE=true` so the grader / demo can advance the clock.
3. **Project → Settings → Deployment Protection → disable it for Production** so the public URL has no login wall. Submit the production domain, not a preview URL.
4. `vercel.json` registers a daily cron on `/api/cron/tick` (Hobby limit). The app does **not** depend on it: timers also run at the start of every API request
   that touches a campaign, and from the `advance-time` test endpoint.

### Environment variables

| Variable | Default | Notes |
|---|---|---|
| `DATABASE_URL` | – | Supabase **Transaction pooler** string (port 6543). Empty locally ⇒ in-memory PGlite. `PGLITE_DIR=.pglite` keeps local data. |
| `ANTHROPIC_API_KEY` | – | Reply classifier. Without it (or if the call fails / exceeds 10 s / returns invalid JSON) the keyword fallback is used. |
| `ANTHROPIC_MODEL` | `claude-sonnet-5-5` | |
| `EMAIL_MODE` | `simulated` | `simulated`: emails go to the `emails` table (the outbox). `resend`: also sent via Resend (still written to the outbox). |
| `RESEND_API_KEY`, `EMAIL_FROM` | – | Only for `EMAIL_MODE=resend`. |
| `REMINDER_AFTER_MIN` | `30` | Silence → one reminder. |
| `NO_RESPONSE_AFTER_REMINDER_MIN` | `30` | Still silent after the reminder → `NO_RESPONSE`. |
| `CAMPAIGN_DEADLINE_MIN` | `120` | Any non-final invitation is forced to `NO_RESPONSE`. |
| `TEST_MODE` | – | `true` enables `POST /api/campaigns/:id/advance-time` and the UI's "Advance time" button. |

Timer values are snapshotted onto each campaign at upload.

## API

All endpoints return JSON and send CORS headers. Replace `$B` with the base URL (e.g. `https://your-app.vercel.app`).

```bash
# health
curl $B/api/health                                   # {"ok":true}

# upload a roster -> 201 {ok,campaign_id,invitations,warnings} | 422 {ok:false,errors,warnings,...}
curl -X POST $B/api/campaigns -F "file=@public/Glowleaf_Input_Template.xlsx"

# a creator replies (invite_id + body; "from" optional)
curl -X POST $B/api/campaigns/$ID/replies -H 'content-type: application/json' \
  -d '{"invite_id":"INV-001","body":"Can we do 12,000?"}'
# -> {"invite_id":"INV-001","status":"CONFIRMED","agreed_fee":12000,"action_taken":"confirmed","emails_sent":[...]}

# inbound-email style: the invite id is parsed from the [INV-XXX] subject
curl -X POST $B/api/replies -H 'content-type: application/json' \
  -d '{"subject":"Re: [INV-001] Collaboration invite: Glow Serum Launch","body":"Yes, happy to do it","campaign_id":"'$ID'"}'

curl $B/api/campaigns/$ID                            # all invitations with state and history
curl $B/api/campaigns/$ID/emails                     # the full outbox
curl $B/api/campaigns/$ID/summary                    # {complete, lines:[...], text:"..."}

# TEST_MODE only: move this campaign's clock forward and run the timers
curl -X POST $B/api/campaigns/$ID/advance-time -H 'content-type: application/json' -d '{"minutes":30}'

curl -X POST $B/api/cron/tick                        # what the Vercel cron calls (GET also works)
curl $B/api/emails                                   # newest emails across all campaigns (handy after a 422)
```

Reply fields are accepted under common aliases (`invite_id`/`inviteId`, `body`/`reply`/`text`/`message`, `subject`).

## Email formats

* Every email about an invitation starts with `[INV-XXX]` (e.g. `[INV-001] Collaboration invite: Glow Serum Launch`, `[INV-001] Reminder: …`, `[INV-001] Confirmed: …`).
* Exceptions: `ESCALATION [INV-004]` (to the manager) and `Creator outreach summary`; the failed-upload notice is `Roster validation failed`.
* The summary body is only these lines, in file row order (one email per distinct manager, containing only their invitations):

```
INV-001 | CONFIRMED | 12000
INV-002 | DECLINED | -
INV-003 | NO_RESPONSE | -
INV-004 | ESCALATED | -
```

## Tests

`npm test` runs the full suite (100+ tests): parser and validator, the money / fee parser, classifier (fallback, mocked LLM, timeouts, invalid JSON, overrides), guardrail,
timers, and the 17 scenarios from the spec end to end through the real route handlers (embedded Postgres). To run the suite against a real Postgres server instead, set `TEST_DATABASE_URL`.

## Assumptions

* Opt-out counts as `DECLINED` in the summary.
* Silence after a counter or a clarification question gets one reminder, then `NO_RESPONSE`. The reminder allowance is **per waiting stage**: it resets when a new
  question (counter / clarification) goes out after a reply.
* `ESCALATED` is final for the system; the manager handles it from there. A request is only escalated if the invitation's deliverables do not already cover it.
* Any creator row with no email blocks the whole upload (an incomplete file). Missing or non-numeric fees only block for creators who are actually invited.
  Blank `campaign` / `deliverables` / `post_deadline` and past or unparseable deadlines are warnings, not errors.
* Whole-file and whole-sheet validation errors have `row: null`; header problems report row 1.
* A failed upload still creates a record (status `rejected`, returned as `campaign_id` in the 422 body) so its outbox (the manager notice only) can be inspected. No creator email is ever written for it.
* A creator naming a fee `X <= max_fee` (even below the standard fee) is a clear yes to `X`. `X > max_fee` gets exactly one counter at `max_fee`; asking again is a polite no that repeats no numbers.
* "Unclear" includes ranges, several competing fees, hedging ("maybe"), off-topic text and a bare question. Unclear twice is treated as no.
* Invite IDs repeat across uploads, so `/api/replies` takes an optional `campaign_id`; without it, the most recent campaign with an *open* invitation of that ID is used.
* The reply response's `emails_sent` lists emails about that invitation; the manager summary is flagged with `summary_sent: true`.
* `GET …/summary` returns `lines` only once the campaign is complete (all invitations, across managers); the emails themselves are split per manager.
* The brief's section 14 (instructor example) was not provided; the endpoints above follow the spec and are tolerant of alias field names.
