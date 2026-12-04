# AI-assisted lifecycle and client collaboration: audit and plan

4 December 2026, on commit `40908dc`.

## 1. What exists and is reused

| Need | Reused | Missing |
|---|---|---|
| Permissions | `permissions` tables, `app.can/canp`, `src/lib/permissions.ts` | AI, requirement, test and document permissions |
| Backlog | `tasks` with types epic, story, task, chore; parents, points, milestones | Requirements |
| Sprints | `sprints`, planner, reports | A client's way to ask for one |
| Bugs | workflow, comments with internal notes, attachments, client reporting | "Needs information", client-friendly status, AI help |
| QA | bug verification, task testing stage | Test cases and results |
| Requests | `client_requests` with review, discussion, notifications | Priority, number, history, attachments, sprint requests |
| Client work | `client_tasks`, milestones, shared files, meetings | Reading and commenting on shared tasks, accepting finished work |
| Documents | file attachments | Written documents and reports |
| AI | none | everything |

## 2. Database changes (additive)

- `…21_ai.sql`: workspace AI settings with recorded consent, usage records without prompts, limits.
- `…22_delivery_records.sql`: requirements, test cases and runs, documents.
- `…23_client_collaboration.sql`: request priority, number, history, sprint requests and attachments; client comments and reviews on shared tasks; "needs information" on bugs.

## 3. Permissions added

| Permission | Owner/Admin | PM | Developer | QA | Client |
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

## 4. AI architecture

Browser → `/api/ai/run` → `AIService`: configuration, permission, context (read with the **caller's** session, so row level security bounds it), redaction, quota reservation, provider, schema validation, usage record. The provider sits behind one interface; Gemini is the first. The result is a proposal. Applying it uses the same functions and policies as typing it by hand, after the user edits and confirms. The AI has no tools and can run nothing.

Google's documentation read on 4 December 2026:

- Default model `gemini-3.5-flash-lite` (stable, free tier, recommended for low cost), set by `AI_MODEL`.
- Per-model free limits are shown only in AI Studio, so the app enforces its own and never states Google's.
- **On the free tier Google may use submitted content to improve its products, people may review it, and Google says not to send sensitive, confidential or personal information.**
- **Apps offered to users in the EEA, UK or Switzerland must use the paid tier.**

So AI is off for every workspace until an owner or admin accepts that disclosure; names and email addresses are not sent; secrets and addresses found in text are redacted.

## 5. Screens

AI Assistant page; AI actions inside workspace, project, bug and request forms and on requirements, sprints, bugs and tests; project tabs for Requirements, Test cases, Documents, and a client's shared work; request and bug screens extended; AI settings tab.

## 6. Security and tests

Row level security on every new table; functions for every client write; direct database tests per role; a local stand-in for Gemini for success, invalid output, rate limit, quota, timeout, outage, missing key, disabled, cross-workspace and injection cases; browser checks. Nothing calls the real Gemini API until a key is configured.
