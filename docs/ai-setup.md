# AI assistant: setup, use and limits

AI help is optional. Without a key, or with AI switched off, every workflow works as before.

## What you need

- A Google AI Studio API key. A ChatGPT Plus or Claude Pro subscription is not an API key and cannot be used, and no consumer chat website is automated.
- Database updates `…21_ai.sql`, `…22_delivery_records.sql` and `…23_client_collaboration.sql` (see [Upgrading](#upgrading-an-existing-database)).
- `SUPABASE_SECRET_KEY` on the server: usage and limits are recorded with it.

## Before you use the free tier

Read Google's current [Gemini API terms](https://ai.google.dev/gemini-api/terms) yourself. As read on 4 December 2026:

- On the unpaid tier Google may use what you send to improve its products, human reviewers may read it, and Google says not to submit sensitive, confidential or personal information.
- Applications offered to users in the European Economic Area, Switzerland or the United Kingdom must use paid services.
- The free allowance is limited per model and per Google project. The API does not report what is left; AI Studio shows your limits.
- If you enable billing on the Google project, calls are charged. ProjectPulse never switches model or tier by itself.

## Get a key and configure

1. Open [Google AI Studio](https://aistudio.google.com/), create an API key in a project **without billing** if you want to stay on the free tier.
2. Set the variables below (`.env.local` locally; never commit it).
3. Restart the server.
4. Sign in as a workspace Owner or Admin: **Settings → AI assistant**, read the notice, tick accept and "Allow members", save, then **Test connection**.

| Variable | Secret | Default | Meaning |
|---|---|---|---|
| `GEMINI_API_KEY` | Yes | none | Without it the app shows "configuration required" |
| `AI_ENABLED` | No | `true` | `false` switches AI off for the whole deployment |
| `AI_PROVIDER` | No | `gemini` | Only `gemini` is implemented |
| `AI_MODEL` | No | `gemini-3.5-flash-lite` | Check the [model list](https://ai.google.dev/gemini-api/docs/models) and [pricing](https://ai.google.dev/gemini-api/docs/pricing) before changing |
| `AI_MAX_REQUESTS_PER_USER` | No | `20` | Per person per UTC day |
| `AI_MAX_REQUESTS_PER_WORKSPACE` | No | `100` | Per workspace per UTC day |

`AI_API_BASE` exists for tests and only accepts an address on this computer.

### Netlify

Add the same variables under **Site configuration → Environment variables**, mark `GEMINI_API_KEY` as secret, and deploy again. Never prefix any of them with `NEXT_PUBLIC_`. The provider call gives up after 40 seconds; Netlify's documented limit for a synchronous function is 60 seconds.

## Upgrading an existing database

For a database that has migrations 01–19, back it up, then:

```bash
npm run db:bundle -- --from 20261208
```

Paste `supabase/upgrade.sql` into Supabase → SQL Editor, run it once, and deploy the new code at the same time. It includes migration 20 (Google Meet) and 21–23. It runs in one transaction, so a failure changes nothing. It only adds tables, columns and functions and redefines functions; existing records are kept. There is no down migration: to roll back, restore the backup.

## Where it appears

| Place | Offered | Who (default permissions) |
|---|---|---|
| **AI assistant** in the sidebar | Questions, progress, request wording, bug drafts, requirements, review, breakdown, sprint suggestion, tests, coverage, reports, project draft | Whatever the role allows |
| New workspace dialog | Plan with AI | Those who may create workspaces |
| New project dialog | Draft with AI | Owner, Admin |
| Requirements | Draft, check, improve, convert into tasks, test cases | Owner, Admin, PM (tests: also QA) |
| Backlog and sprints | Suggest a sprint, break down an idea, summary, retrospective | Sprint planning: Owner, Admin, PM |
| Task | Explain, test cases | Team (tests: Owner, Admin, PM, QA) |
| Bug form and bug | Structure or improve the report, analyse, regression tests | Anyone who may report; analysis: team |
| New request | Improve with AI | Client, Owner |
| Documents, meetings, project overview | Write reports, summarise a meeting, explain progress | Writing: those who manage documents |

## The rules every request follows

1. Browser → `POST /api/ai/run` (same origin, signed in, at most 8 a minute per person per server instance).
2. Permission is read from the database for that person, workspace and project.
3. Context is read **with the person's own session**, so row level security bounds it. A client's request contains only what is shared with them. Member names and addresses are not added, and keys, passwords and addresses found in text are removed on a best-effort basis.
4. A slot is reserved in the database (permission, workspace switch, daily and monthly limits) before the provider is called.
5. The answer is accepted only in the expected shape. Unknown fields are dropped.
6. The person reviews and edits it. **Apply** writes with their own session, so row level security and triggers decide, and is recorded in the audit log (`ai.applied`).

The model has no tools. It cannot read the database, run anything, invite people, change roles or delete records. Instructions hidden in project text are treated as data; the guarantee against misuse is step 6 and the database, not the model's obedience.

AI never approves a requirement, starts a sprint, closes or reassigns a bug, or records a test result.

## Limits and errors

Request text is limited to 8,000 characters and gathered context to 24,000; answers to 8,192 tokens. Limits count requests that reached the provider, including failed ones.

| Message | Cause | What to do |
|---|---|---|
| Not set up | No key, or `AI_ENABLED=false` | Configure and restart |
| Switched off | Workspace setting | Owner or Admin enables it |
| Today's / this month's requests used | ProjectPulse limits | Wait, or raise the limit |
| Provider's daily free allowance used up | Google's 429 for the day | Wait; do not expect the app to switch to a paid model |
| Too many requests | Google's per-minute 429 | Wait a minute |
| Key refused / model not available | Wrong key or `AI_MODEL` | Fix the variable; use Test connection |
| Answer could not be used | Malformed or truncated reply | Try again with a smaller request |

**Test connection** asks Google about the configured model without generating anything.

## What is stored

`ai_requests` keeps who, when, which feature, status, model, token counts, duration and whether it was applied. Prompts and answers are not stored or logged. Rows are kept until the workspace is deleted. Owners and Admins see the workspace's history; others see only their own.

## API

| Endpoint | Body | Answers |
|---|---|---|
| `POST /api/ai/run` | `{ feature, workspaceId, projectId?, ids?, input }` (`workspace_plan`: `{ feature, input, accepted: true }`) | `{ requestId, output, model }`, or `{ code, error }` with 400, 401, 403, 413, 422, 429, 502, 503 or 504 |
| `POST /api/ai/check` | `{ workspaceId }`, needs `ai.manage` | `{ ok, model? , error? }` |

Features and their answer shapes are in `src/lib/ai/features.ts`.

## Code map and adding a provider

| Part | File |
|---|---|
| Provider interface (`AIProvider`) | `src/lib/ai/provider.ts` |
| Gemini | `src/lib/ai/gemini.ts` |
| Choosing the provider | `src/lib/ai/server.ts` |
| Service: limits, validation, usage (`runAI`) | `src/lib/ai/service.ts` |
| Context builder, redaction | `src/lib/ai/context.ts`, `redact.ts` |
| Features, schemas, validation | `src/lib/ai/features.ts` |
| Apply (action executor) | `src/components/ai/apply.ts`, `src/lib/ai/rows.ts` |

Another provider implements `AIProvider`, is selected in `server.ts`, adds its variables to `config.ts` and `.env.example`, and needs the disclosure text and `app.ai_disclosure_version()` updated so consent is asked again.

## Testing

```bash
npm test
```

`tests/ai.test.ts` runs the service against a local stand-in for Gemini (`tests/helpers/gemini.ts`) and the real migrations: success, shape validation, invalid and truncated answers, both kinds of 429, outage, timeout, disabled, quotas, missing key, other tenants and unassigned projects, injection text, and writes attempted by roles that may not. **No test calls Google.** After adding a key, use Test connection and try one request yourself.
