# ProjectPulse transformation: report

Phases 0 to 8 of the master brief, 10 December 2026. Plan: [PLAN.md](PLAN.md). Starting audit: [AUDIT.md](AUDIT.md).

**Status: READY FOR PREVIEW DEPLOYMENT.** The work is committed on `projectpulse-initial-build`; nothing is deployed. Production needs your approval and the live checks under [Outstanding](#outstanding).

## A. Architecture

Unchanged in shape: Next.js 16 and React 19 on Netlify, Supabase (Postgres, row security, sign-in, files) in Tokyo, Gmail SMTP, Zoom, Gemini (optional), Firebase push. Permissions are still decided in the database.

- **No database change.** No migration, no change to row security or roles, no data touched.
- **Dependencies:** `firebase` 13.4 → 13.5. Nothing added or removed.
- **Weaknesses that remain:** no end-to-end test suite; task and bug lists still load every record (faster, but not paged by the server); the database is a long way from the server functions.

## B. Design

- Inter now actually loads (it was named but never fetched). Only the main Latin file is fetched ahead.
- One set of colour, size, shadow and spacing tokens for light and dark. Interface green `#16865B` / `#3ECF8E`; logo and emails keep forest green `#1a4d3a`.
- Smallest sizes (10 and 11px) removed from ordinary text. Buttons, fields, cards, tables, tabs, badges and dialogs share one style.
- Shell: compact sidebar with the open project's five groups; phone bottom bar with a "More" sheet and back arrow; section pickers on phones for projects and settings.

## C. Product

| Who | Home now shows first |
|---|---|
| Owner, admin, project manager | Project health with the reason, new bugs, testing and quality, client requests, current sprint, due dates, meetings, pending invitations, latest activity |
| Developer | Own tasks, own bugs, current sprint, due dates, meetings, activity; a nudge for work with no update for a week |
| QA | Fixes to check, test cases to run (failed first, "run again" when the fix is in), quality figures, sprint, due dates |
| Client | Work waiting for their OK, projects, milestones, recently finished work, requests, reported problems, meetings |

- **Projects:** the list says why a project needs a look; phone buttons fit one row.
- **Boards:** column buttons on phones.
- **Bugs:** "Make a task" turns a report into a linked task.
- **Testing:** counts of failed, blocked and not run; "Report bug" from a failed case.
- **Client pages:** the thing to act on comes first on a phone, with its status under the title.
- **"+ New"** inside a project selects that project.
- **AI, meetings, notifications:** same behaviour and workflows, new styling. Meetings are Zoom only; there is no Google Meet or Google Calendar code.

## D. Technical

- **Long lists:** after the first 500 rows, pages are fetched three at a time instead of one by one.
- **Home:** no longer downloads the long text of every bug.
- **Packages:** high-severity warnings 4 → 0. Eight moderate ones remain, all inside `firebase-admin`; the fix is a major upgrade, and the flaw (`uuid` with a caller-supplied buffer) is not on a path this app uses.
- **Email:** the mail connection now closes when a send or batch finishes, so a sleeping function cannot wake holding a dead one. "Accepted by Gmail" still does not mean it reached an inbox.
- **Fixed on the way:** the "invite your team" step asked a table that does not exist (`invitations` instead of `workspace_invitations`).
- **Page code:** Home 325 KB compressed (322 KB at the start).

### Checks run

| Check | Result |
|---|---|
| Unit, database, row-security, role, tenant, email, Zoom and AI tests (fake services) | 457 passed, 0 failed |
| Type check, lint, production build | Passed |
| Automated accessibility scan (WCAG 2.2 AA rules) in a local copy: the main screens at desktop, in light and dark, and at phone width, across the roles | No violations after fixes (not scanned: invitation, email confirmation, password reset and first-run pages) |
| Browser console | No errors on the screens checked |
| End-to-end tests | **Not run: none exist** |
| Real Zoom, Gmail, Gemini and push from this build | **Not run** |
| Screen reader, real phones, live site | **Needs a person** |

A second reviewer then read the changes for bugs and permission problems. It found no permission leak or data loss, and four smaller faults, all fixed and re-tested: a task made from a bug could be moved to another project and fail to link; a client's Home could show only past milestones; the tester's test card claimed everything had passed when there were no test cases; and "Keyboard shortcuts" did nothing from the phone's "More" sheet.

### Recommended later (needs your approval)

- Index `test_cases (workspace_id)`; the QA and manager home pages now read by workspace.
- Server-side paging and filtering for tasks and bugs, once a workspace passes a few thousand records.
- A "blocked" state for tasks, if you want it on dashboards (a database change).
- `firebase-admin` 14.

## E. Hosting (Netlify Free)

**Configuration:** `netlify.toml` runs `npm run build` and publishes `.next`; Node 24 from `.nvmrc`; two scheduled functions (daily delivery, meetings every 10 minutes); `proxy.ts` handles sign-in checks. Every variable the code reads is in `.env.example`; none of the secrets has a `NEXT_PUBLIC_` name. No new variable is needed for this release. Setup steps: [SETUP.md](SETUP.md).

**Free limits** (looked up 10 December; check each dashboard, they change):

| Service | Limit | What happens |
|---|---|---|
| Netlify | 300 credits a month; a production deploy costs 15; bandwidth, compute and requests also spend them | Sites pause until the next cycle |
| Supabase | 500 MB database, 1 GB files, 5 GB egress, 50,000 monthly users, 2 projects, no backups | Pauses after a week idle |
| Gmail SMTP | About 500 messages a day (not confirmed on a Google page for personal accounts) | Sending is refused for up to a day |
| Gemini | Varies by model; shown in Google AI Studio. Free-tier content may be reviewed by Google | Requests refused until reset |
| Zoom | Free meetings end at 40 minutes, 100 people | Meeting ends |
| Firebase Cloud Messaging | No charge | — |

None of this promises zero cost or uptime.

### Release checklist

1. Push `projectpulse-initial-build`. The repository was public when SETUP.md was written, so check that before pushing the reports.
2. Optional preview: open a pull request. A Netlify preview uses your **live database and real email** unless its variables differ, so do not test sending there.
3. Export the database (the free plan has no backups).
4. Merge to `main`. **Merging deploys**, so this is the point of approval.
5. On the live site: sign in as each role; confirm a client sees no internal work; upload and download a file; run both scheduled functions; send one test email and look for it in the inbox; schedule one Zoom meeting.
6. Watch Netlify function logs and credit use for a day.

**Rollback:** in Netlify, publish the previous deploy. No database change means nothing else to undo.

## F. Screens

You asked not to be shown screenshots after Phase 2. Screens were checked in a local copy with made-up data.

## Outstanding

- Push, pull request and deploy: your decision.
- Live checks still open from before: password reset, inbox (not spam) delivery, an outside guest joining Zoom, push on a device.
- Gemini is not configured on the live site, so AI is off there.
- Real phones, keyboard-only use and a screen reader.
