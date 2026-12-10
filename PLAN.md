# ProjectPulse transformation: plan

Phase 0 of the master brief. Findings behind it are in [AUDIT.md](AUDIT.md). Hosting stays on Netlify; nothing is deployed without your approval.

## Feature inventory

| Module | Screens | Main data |
|---|---|---|
| Sign-in and onboarding | sign in, sign up, reset, verify email, accept invitation, first-run setup | `profiles`, `workspace_invitations` |
| Workspaces | list, create, switch, trash and restore | `workspaces`, `workspace_members`, `workspace_creators` |
| Home | one page per role: next step, attention list, own work, optional charts | read-only |
| Work | tasks (list and board), bugs, sprints (including shared across projects) | `tasks`, `bugs`, `sprints`, `sprint_groups`, comments, history |
| Projects | list, project page in 5 groups, team, settings | `projects`, `project_members`, `project_roles`, `milestones` |
| Quality and documents | requirements, test cases and runs, documents | `requirements`, `test_cases`, `test_runs`, `documents` |
| Client collaboration | requests, shared work and review, problem reports, follow-up questions | `client_requests` and history, `work_reviews` |
| Meetings (Zoom) | list, calendar, requests, notes, follow-ups, recurrence, outside guests | `meetings`, `meeting_*`, `action_items`, `zoom_connection` |
| Notices and email | bell, list, preferences, email, push | `notifications`, `email_*`, `push_tokens` |
| AI (off until a key is set) | assistant and "Draft with AI" buttons: generate, review, apply | `ai_settings`, `ai_requests` |
| Records | reports, activity, security history, export, import, trash, files | `audit_logs`, `export_jobs`, `attachments` |
| Settings | profile, security, appearance, notifications, workspace, workflow, Zoom, AI | `retention_settings`, permission tables |

## Architecture

```
Browser (React 19)                      writes with the user's own token ─┐
   │ pages                                                                │
Netlify (Ohio): proxy.ts checks the token → server components → route     │
   │            handlers (email, push, Zoom, AI, exports)                 ▼
   │            scheduled: daily delivery, meeting sync (every 10 min)  Supabase (Tokyo)
   └──► Gmail SMTP · Zoom API · Gemini · Firebase                       Postgres + row security,
                                                                        Auth, Storage
```

Permissions are decided in the database (row security and functions). `src/lib/permissions.ts` only decides what to show.

## Audit figures, checked again today

| The brief says | Found |
|---|---|
| 36 server pages, 22 handlers, 8 static, 30 updates, 63 tables | Correct |
| 19 list queries fetching up to 500 | They read **every** row, 500 at a time: there is no cap |
| About 23 queries on Home | Correct, sent together |
| 441 tests, type check and lint clean | Correct |
| 4 high package warnings | Correct (plus 8 moderate, none critical) |
| Mail connection reuse | Real. It fails on Cloudflare; on Netlify the risk is smaller but present. Fix in Phase 6 |
| Google Meet / Google Calendar | **Not in the app.** Meetings are Zoom only. Zoom is kept |
| End-to-end tests | None exist |

## Risks

1. **No end-to-end tests.** Visual changes are checked by screenshots and an automated accessibility scan, not by scripted journeys.
2. **Lists have no upper limit.** Pages slow down as records grow (Phase 6: paging).
3. **Email can be lost** if a reused connection has died (Phase 6).
4. **"Blocked" exists only for test results**, not tasks. A blocked-task view would be a database change and needs your approval.
5. **Interface accent differs from the logo.** The brief's palette (`#16865B`, `#3ECF8E`) is brighter than the logo's forest green (`#1a4d3a`). The logo and emails keep the approved brand unless you say otherwise.
6. **Brief's muted text `#727A84`** is below the 4.5:1 contrast the brief also requires, so it is used only for icons and disabled things.

## Phases

| | Phase | Main work | Shown to you |
|---|---|---|---|
| 1 | Design foundation | Real font, tokens, type scale, light and dark, buttons, fields, cards, tables, tabs, badges, dialogs, touch sizes | Before and after screenshots |
| 2 | Shell | Sidebar, top bar, breadcrumbs, search, notices, menus, phone navigation | Screenshots |
| 3 | Home, per role | Owner or admin, manager, developer, tester, client | Screenshots per role |
| 4 | Core modules | Projects, tasks, board, backlog, sprints, bugs, tests | Screenshots |
| 5 | Collaboration | Client journey, requests, meetings, reports, settings, notices, profile | Screenshots |
| 6 | Technical | Paging and queries, package updates, email reliability, speed, accessibility | Measurements |
| 7 | Final checks | All tests, build, visual and security review, Netlify settings | Report |
| 8 | Deployment preparation | Checklist, rollback, free-tier limits | Your approval before any deploy |

The five project menu groups, the five roles, the meeting provider (Zoom) and the email provider (Gmail) stay as they are. No database change is planned; any that turns out to be needed will be proposed first.
