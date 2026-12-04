# AI-assisted lifecycle and client collaboration: release report

4 December 2026, branch `projectpulse-initial-build`, on top of commit `40908dc`. **Not deployed, and the database updates are not applied to the live project.**

## Verdict

Built and verified locally against the real migrations and local stand-ins. **Not production-verified**: no request has been sent to Google Gemini (no key is configured), the live database does not have updates 20–23 (checked read-only today), and nothing was deployed to Netlify.

## What was implemented

- **AI service**: one provider interface with Gemini behind it; configuration, permission, tenant-scoped context, redaction, quotas, response validation and a usage record around every call. The model has no tools. Nothing is saved until a person reviews and applies it.
- **AI in the workflows**: AI assistant page; planning a new workspace; drafting a project; requirements (draft, improve, check, convert to tasks); sprint suggestion, summary and retrospective; bug drafting, improvement, analysis and regression tests; test cases and coverage gaps; eleven kinds of report; task explanation; request wording; progress explanation.
- **AI settings**: consent with disclosure, on/off, per-person, daily and monthly workspace limits, counters, request history without content, connection test, configuration-required and quota states.
- **New records**: requirements with approval, test cases with recorded runs, project documents.
- **Client collaboration**: sprint requests through to a planned sprint; request categories, priority, numbers, history and attachments; shared work with comments and acceptance; questions back on bug reports; client-friendly bug stages; the client's own urgency on a report; notifications and email for these.

Details: [ai-setup.md](ai-setup.md), [client-collaboration.md](client-collaboration.md), [aidlc-plan.md](aidlc-plan.md).

## Acceptance criteria

| # | Criterion | State |
|---|---|---|
| 1 | Contextual AI across the lifecycle | Done; stand-in provider only |
| 2 | AI proposals for workspaces and projects | Done |
| 3 | Requirements and backlog intelligence | Done |
| 4 | Sprint recommendations | Done; creates planned sprints only, after confirmation |
| 5 | Bug and QA assistance | Done |
| 6 | Review and confirmation before saving | Done |
| 7 | AI cannot bypass permissions | Done; tested against the database and endpoints |
| 8 | Client is an active collaborator | Done |
| 9 | Sprint requests | Done |
| 10 | Client bugs, feature and change requests | Done |
| 11 | PM and Admin process client items | Done |
| 12 | Server and RLS enforcement | Done |
| 13 | Existing data and workflows intact | Full test suite passes; upgrade applied to a populated test database with records unchanged. Not yet applied to the live database |
| 14 | Free-tier limits handled | Done with simulated provider errors; never switches to a paid model |
| 15 | Works on Netlify | **Not verified.** Production build succeeds locally |

## Role and permission changes

| Permission | Owner / Admin | PM | Developer | QA | Client |
|---|---|---|---|---|---|
| `ai.use` | yes | yes | yes | yes | yes |
| `ai.manage` | yes | – | – | – | – |
| `requirement.view` | yes | yes | yes | yes | shared only |
| `requirement.manage`, `requirement.approve` | yes | yes | – | – | – |
| `test.view` | yes | yes | yes | yes | – |
| `test.manage`, `test.execute` | yes | yes | – | yes | – |
| `document.view` | yes | yes | yes | yes | shared only |
| `document.manage` | yes | yes | – | yes | – |
| `work.review` | yes | – | – | – | yes |

Permissions that change records apply on assigned projects (Owners and Admins on all). A new **AI assistant** section appears for anyone with `ai.use`. No existing permission was widened. Observed matrix: [role-matrix.md](role-matrix.md).

## Database

| Migration | Adds |
|---|---|
| `20261209000021_ai.sql` | `ai_settings`, `ai_requests`, consent, limits, apply record |
| `20261209000022_delivery_records.sql` | `requirements`, `test_cases`, `test_runs`, `documents` |
| `20261209000023_client_collaboration.sql` | Request priority, number, details, history and files; shared comments; `work_reviews`; bug questions and `reporter_priority`; two notification types |

All are additive (some functions and two check constraints are redefined). Existing client requests are numbered and given a first history entry. There is no down migration; roll back from a backup.

## Environment variables

New, all optional, server only: `GEMINI_API_KEY` (secret), `AI_ENABLED`, `AI_PROVIDER`, `AI_MODEL`, `AI_MAX_REQUESTS_PER_USER`, `AI_MAX_REQUESTS_PER_WORKSPACE`. `AI_API_BASE` is for tests and accepts only this computer.

## What you need to do

1. Back up the live database. Run `npm run db:bundle -- --from 20261208`, paste `supabase/upgrade.sql` into Supabase → SQL Editor, run it once. **Deploy the new code at the same time**: client requests need the new database.
2. If nobody can create a workspace yet: sign up, then `npm run admin:grant -- <your email>`.
3. Read the Gemini terms, create a key in Google AI Studio, set `GEMINI_API_KEY`, restart.
4. Settings → AI assistant: accept, switch on, **Test connection**, then try one real request and one apply.
5. Review the new Gemini paragraph in the privacy policy (`/privacy`), and decide whether the free tier's data terms and the EEA/UK/Switzerland restriction are acceptable for your users.
6. Deploy to Netlify with the same variables and repeat step 4 there.
7. Still open from earlier: Google Meet setup ([google-meet-setup.md](google-meet-setup.md)) and a real calendar event test.

## Tests and results

| Check | Result |
|---|---|
| `tests/*.test.ts` | 331 passed, 0 failed (includes 32 AI and 24 lifecycle tests) |
| Type check, lint, production build | Passed |
| Upgrade file on a populated database at migration 19 | Applied; record counts unchanged |
| AI endpoints called directly | Signed out 401, cross-site 403, unknown feature 400, oversized 413, other tenant / unassigned project / beyond role 403; key absent from responses, the settings page and browser files |
| Browser, with local stand-ins | AI settings and connection test; requirements draft to saved record and audit entry; project draft; workspace plan; sprint suggestion to planned sprint (an invented item key was not moved); request and bug AI filling forms; sprint request approval and sprint creation; client acceptance and message; bug question and reply notice; quota-used-up message; narrow screen assistant |
| Every page requested as eight identities | No server errors; pages without access showed denied or not-found and leaked nothing checked. Run before the last three small additions |

Not done: real Gemini, real Supabase Storage for request attachments, real email for the new notice types (composition is tested), a screen-reader session.

## Known limitations

- Whether Gemini accepts the response schema field as sent is unconfirmed; on a schema error the request is retried without it and the answer is still validated.
- Large projects are read partially (bounded rows and 24,000 characters), so duplicate, gap and report results can miss things.
- Answer quality is untested with a real model. Drafts can be wrong.
- Redaction in free text is best-effort.
- The per-minute limiter is per server instance; the daily and monthly limits are in the database. There is no monthly limit per person.
- Suggested items on a client's sprint request are free text; clients cannot browse the internal backlog.
- A client's bug is the team's bug record, so there is no separate "convert to internal bug" step.
- AI supports Gemini only; there is no streaming or conversation memory.

## Files changed

- New: `src/lib/ai/`, `src/components/ai/`, `src/app/api/ai/`, pages `assistant` and `shared/[taskId]`, components `ai-settings`, `assistant`, `requirements`, `test-cases`, `documents`, `shared-work`, migrations 21–23, tests `ai` and `lifecycle` with helpers `gemini` and `supabase`, three documents and this report.
- Changed: request, bug, task, discussion, project, workspace, settings and navigation components; permissions, constants, schemas, types, workspace and task loading; email composition and templates; privacy policy; `.env.example`, `README.md`, `docs/security.md`, `docs/role-matrix.md`; tests `access`, `roles`, `deployment`.
