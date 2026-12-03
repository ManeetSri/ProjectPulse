# Stabilization, Gmail and Netlify report

> Email has since moved from the Gmail API to Gmail SMTP: see the [SMTP report](smtp-email-report.md). Section 3 below records the earlier state.

Date: 3 December 2026. Branch `projectpulse-initial-build`. Nothing in this pass was committed, pushed or deployed; the live database was only read; no record was deleted; no real email or push message was sent.

## Status

| Status | Items |
|---|---|
| **Tested and verified** (automated tests, local builds, stand-in database) | Parallel page loading; instant updates with rollback; messages; Netlify build and local Netlify emulation; clean install, type check, lint, 183 tests and production build on Node 24; client rule, meeting invitation queue and permissions on the real migration files; test-data preview |
| **Implemented, awaiting your action** | Migration 15 on the live database; Gmail sending; meeting invitation email; sign-up, reset and email-change email through the hook; push on a deployed address |
| **Blocked by external accounts** | Netlify deployment and its checks; real Gmail delivery; real-mailbox tests; signed-in tests of the new features on a live system |
| **Not implemented** | Live push of other people's changes (realtime); delivery and bounce tracking (Gmail does not report it to the app) |
| **Not done** | Browser walk-through of the six roles after these changes; real mail and calendar clients; screen reader session; listening to the sounds; deletion of test data (needs approval) |

## 1. Issues found

| # | Severity | Issue | Root cause |
|---|---|---|---|
| 1 | High | Pages slow | Database calls made one after another (11 steps on the dashboard); the database is in Tokyo and the server in the eastern United States |
| 2 | High | New and edited records appeared late, or only after a reload | The screen waited for a full server re-render after every save; nothing showed the change in between |
| 3 | High | Unsupported Node version | The project pinned 22.x while the Firebase packages require 24.12 or newer; this computer runs Node 20 |
| 4 | Medium | A project could hold several client accounts, beside two free-text client fields | No rule in the database; two unrelated notions of "client" |
| 5 | Medium | Meeting invitations were ordinary notification email: no calendar file, no per-person status, no retry, nothing sent for a changed title, agenda or link | Built as a side effect of notifications |
| 6 | Medium | Sign-up and reset email depended on a provider's SMTP | Provider choice; replaced as requested |
| 7 | Medium | Error messages vanished after seven seconds | One fixed timer for all messages |
| 8 | Medium | Other people's changes needed a reload | No realtime and no re-read on return |
| 9 | Low | Lists made one extra, empty request each | The pager stopped only on an empty page |
| 10 | Low | Two browser `confirm` dialogs; one generic loading placeholder | Inconsistent feedback |
| 11 | Low | No linter | Never configured; the first run found 18 errors and 7 warnings |
| 12 | Low | Three stored files belong to demo workspaces that no longer exist | Left behind when demo data was removed |

**Working as found** (covered by existing tests, not changed): authentication flows, workspaces, roles and permissions, Row Level Security, projects, sprints, tasks, the bug workflow, files, audit log, trash, export and reports. **Partly implemented:** push (set up locally, never delivered on a real device). **Duplication prevented:** invitations are no longer also sent as notification email.

## 2. Fixes

| Issue | Change | Main files | How checked |
|---|---|---|---|
| 1 | Workspace checks and page queries start together; meeting, bug and dashboard queries batched in parallel; reminders written after the response; token verified locally during rendering (the proxy still asks Supabase) | `lib/data.ts`, `lib/supabase/server.ts`, workspace `layout.tsx`, `overview`, `tasks`, `board`, `backlog`, `bugs`, `meetings`, project pages | Timing below |
| 2 | One layer shows a change at once and drops it if the save fails; used by tasks, board, subtasks, bugs, comments, meetings, attendance, notes, action items, notifications, invitations and trash. Thin progress bar while server data is re-read | `lib/overlay.ts`, `components/live.tsx`, `use-run.ts` and the feature components | Unit tests; in a browser a status change showed while the save was still pending, and a refused save reverted with a message |
| 2, 10 | Messages: success, error, warning, information, in progress; errors stay until dismissed; repeats merge; retry buttons; paused while pointed at | `lib/toasts.ts`, `components/feedback.tsx` | Unit tests; browser |
| 10 | Shaped loading placeholders, shimmer, short transitions, drag lift; reduced-motion respected by the existing global rule; app dialogs replace browser ones | `components/skeletons.tsx`, `globals.css`, `form.tsx`, `files.tsx` | Build; browser |
| New | Optional quiet sounds, created in the browser (no audio files), only after a click or key press, two switches per device, no repeats | `lib/sound.ts`, notification settings | Unit tests for the rules; **not listened to** |
| 4 | At most one client per project, enforced for memberships, role changes, restores and invitations; one "Client account" choice on the project; existing conflicts are reported and left alone | migration 15, project dialog, members, project pages | Database tests, including upgrading a project with two clients |
| 5 | Invitation list filled by the database; email with calendar file for invitation, change, cancellation and removal; stable event ids; per-person status; retry; the meeting is kept whatever happens | migration 15, `lib/email/{meeting-invites,ics,mime}.ts`, `api/meetings/invitations`, meeting screens | Database and unit tests; **no real delivery** |
| 6 | Brevo removed; Gmail API with OAuth refresh; no automatic repeat when a send may have gone out; Supabase Send Email hook with signature check | `lib/email/{gmail,config,auth,service}.ts`, `api/auth/email-hook`, `scripts/email-setup.ts` | Unit tests with a stubbed network; **no call reached Google** |
| 8 | A tab that was hidden for 30 seconds re-reads on return | `components/live.tsx` | Code only |
| 9 | Pages of 500; a short page ends the list | `lib/data.ts` | Timing run (request counts) |
| 3, 11 | Node 24 (`engines`, `.nvmrc`); ESLint with Next's rules; all findings fixed, one line-level exception in a test helper | `package.json`, `eslint.config.mjs`, `lib/client-store.ts` | Clean `npm ci` with no engine warnings |
| 12 | Preview, backup and code-confirmed removal | `scripts/test-data*.ts` | Unit tests; read-only run |

## Performance

Measured on this computer: production builds of the previous commit and of this work, against a stand-in database that waits **120 ms before every answer**, six pages, five timed loads each, whole run repeated twice with matching results.

| Page | Before: time / requests / sequential steps | After |
|---|---|---|
| Dashboard | 1410 ms / 19 / 11 | 415 ms / 17 / 4 |
| Tasks | 918 ms / 14 / 7 | 293 ms / 12 / 3 |
| Board | 904 ms / 14 / 7 | 281 ms / 12 / 3 |
| Meetings | 896 ms / 13 / 7 | 273 ms / 12 / 3 |
| Bugs | 891 ms / 12 / 7 | 277 ms / 11 / 3 |
| Projects | 897 ms / 15 / 7 | 393 ms / 13 / 4 |

These show the effect of fewer waiting steps, not what you will see in production, which was **not measured**. The stand-in returns little data. Netlify's free plan runs server code in Ohio, far from the Tokyo database, and it cannot be moved without a paid plan.

## 3. Email migration

| Check | State |
|---|---|
| Brevo removed (client, webhook route, variables, script, setup guide) | Done |
| Resend removed | Done in the previous pass |
| Other providers or packages | None found |
| Gmail API integration | Implemented |
| OAuth configuration documented | [Setup guide, section 3](netlify-and-gmail-setup.md#3-gmail) |
| Templates | Shared design for invitation, acceptance, welcome, project, task and bug notices, meeting invitation, update, cancellation, removal, reminder, member removal, confirmation, reset, email change, security notices; 21 samples render locally |
| Meeting invitations with `.ics` | Implemented |
| Real Gmail delivery | **BLOCKED**: no Google credentials |

The unused delivery-event function and table from migration 14 stay in the database; the table now also records which hook messages were sent.

## 4. Netlify

| Item | State |
|---|---|
| Configuration | `netlify.toml` (build `npm run build`, publish `.next`), `netlify/functions/daily-delivery.mts` (02:00 UTC), `.nvmrc` 24 |
| Runtime | Node `>=24.12.0 <25` |
| Local `netlify build` | Passed with Next.js Runtime 5.16.10 and Next 16.5.0: server function, proxy as edge function, scheduled function |
| Local Netlify server (emulation, with the adapter declared in a scratch copy) | Sign-in pages, redirects, assets and signed-in pages returned correctly |
| Deployment URL | None: no site was created |
| Production status | **BLOCKED** |
| Open risks | Next 16.5.0 is newer than that adapter release, and its issue tracker has reports of the proxy failing to bundle on earlier 16.x versions; it did not happen locally. Only a real deploy settles it. Free credits allow about 20 production deploys a month |
| Vercel | Left configured for rollback. It also builds from `main` |

Variables and steps: [setup guide, section 2](netlify-and-gmail-setup.md#2-netlify).

## 5. Test data

Read-only preview of the live project:

| Class | Count | Action |
|---|---|---|
| Demo or test workspaces and accounts | 0 | – (the demo data was removed earlier) |
| Real or unmarked workspaces | 1 ("Internal Development") | kept |
| Accounts | 1 | kept |
| Stored files of workspaces that no longer exist (1 logo, 2 exports) | 3 | **proposed for removal, awaiting your approval** |
| Audit records | all | kept: append-only by design |
| Backed up / deleted in this pass | 0 / 0 | |

If "Internal Development" is only a test, name it with `--workspace` and it joins the preview.

## 6. Tests

| Check | Result |
|---|---|
| Clean `npm ci`, Node 24.23.0 | Passed, no engine warnings |
| Type check | Passed |
| Lint | Passed |
| Tests (`npm test`) | 183 of 183 |
| Production build | Passed |
| Migrations on an in-process Postgres, including upgrades | Passed |
| Role and tenant isolation | Existing database tests pass, with new ones for invitation statuses and client changes. Not repeated by hand in the browser |
| Browser, stand-in database | Task list, instant update and rollback, sound settings, project client fields, board at 375 px without page overflow |
| Netlify | Local only, see 4 |

## Behaviour changes

- A project has at most one client.
- Meeting changes now email participants a calendar update (if they allow meeting email).
- Sounds are on by default and can be switched off under **Settings → My notifications**.
- Local development needs Node 24.
- New development packages: ESLint, `eslint-config-next`, Node 24 types.

## What you need to do

1. Install Node 24 on this computer.
2. Run migration 15 ([setup, section 1](netlify-and-gmail-setup.md#1-upgrade-the-database-migration-15)).
3. Review and commit; merging to `main` also redeploys Vercel.
4. Create the Netlify site and add its variables.
5. Set up Google Cloud and run `npm run email:auth`, then `email:send`.
6. Enable the Send Email hook.
7. Run [mailbox-tests.md](mailbox-tests.md) and the [screen reader checklist](screen-reader-report.md#manual-checklist).
8. Decide about the three orphaned files.
