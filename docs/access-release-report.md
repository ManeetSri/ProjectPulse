# Roles, access, requests, notifications and email: release report

4 December 2026. Built on commit `57b8e5e`. **Nothing here is committed, deployed or applied to the live database.** The only thing run against the live project was a read-only preview.

## A. Audit and root causes

The full findings are in [system-audit.md](system-audit.md). In short:

- **The owner could not assign members.** The database allowed it. The control existed only on the eleventh of twelve project tabs, the Members page showed access without a way to change it, and the two live invitations were created before any project existed, so both people joined with none.
- **Email to the owner that had no reason to exist.** That account was created by hand at a made-up domain and marked confirmed. "Confirmed" was treated as "deliverable".
- **Twelve security weaknesses (S1–S12)**, the worst a cross-workspace write through action items.

| Finding | State | Where proved |
|---|---|---|
| S1 cross-workspace write | Fixed | `tests/access.test.ts` |
| S2 anyone creates workspaces | Fixed | access, roles |
| S3 workspace-wide projects grant writes | Fixed (setting removed) | platform, access |
| S4 invitations outlive their sender | Fixed | access |
| S5 Developers and QA reach Roles and Trash | Fixed | access, roles, browser |
| S6 manager changes admins, managers, clients | Fixed | platform, access |
| S7 forged audit entries | Fixed | access |
| S8 authors undo moderation; organiser keeps rights | Fixed | platform, access |
| S9 "Owner" as an ordinary role | Fixed | access, roles |
| S10 downloading another person's export | Fixed | access |
| S11 removed members read notifications | Fixed | access |
| S12 refusal names a project's client | Fixed | access |
| M1–M3 view-only for managers, client requests, access-denied page | Built | access, roles, browser |
| D1 two role sets | Reduced to the same three project role names | platform |
| N1, N2 duplicate or missing notices, no priority | Fixed | access, browser |
| E1–E5 email eligibility, failure handling, repeats, throughput, wording | Fixed | access, email, local mail server. Two parts of E3 are code only: workspace mute on meeting mail, and not re-mailing a refused attendee after a meeting edit |
| U1 silent client replacement | Confirmation added (visibility setting removed) | code only |

## B. Roles and permissions

[role-matrix.md](role-matrix.md) is generated from attempts against the real migrations: every role against every operation.

Selectable roles: **Workspace Admin, Project Manager, Developer, QA, Client**. **Workspace Owner** is a designation: it cannot be chosen or written, and moves only through *Transfer ownership*.

Sections each role is offered (the menu and the page use the same rule, and a test compares both with what the database returns):

| Section | Owner / Admin | Project Manager | Developer | QA | Client |
|---|---|---|---|---|---|
| Dashboard, Projects, Bugs, Meetings, Calendar, Settings, Notifications | Yes | Yes | Yes | Yes | Yes |
| My work, Sprints, Tasks, Board, Backlog, Reports, Activity | Yes | Yes | Yes | Yes | – |
| Requests | Yes | Yes | – | – | Yes |
| Members | Yes | Own projects' people | – | – | – |
| Invitations, Roles & permissions, Data export, Audit logs, Trash | Yes | – | – | – | – |

Rules that decide access:

- Owners and admins open every project. Everyone else needs to be assigned.
- A project role (Project Manager, Developer, QA) decides what that person may do on that project; without one the workspace role applies. A client is a client everywhere.
- Project Managers may read the project record of projects they are not on, and nothing inside it. They add and remove only developers and QA on their own projects.
- Workspaces can be created by active owners and admins, and by accounts the operator grants (`npm run admin:grant`).
- Restoring from trash and permanent deletion are for admins and owners.

Permission names stay as they were (renaming them would have broken stored overrides). Mapping to the requested names: `workspace.members.manage` = `workspace.manage_members`; `project.members.manage` = `project.manage_members`; `project.settings.manage` = `project.update`; `roles.manage` = `workspace.manage_roles`; `bug.update` = `bug.assign` / `bug.resolve`; `qa.manage` = `bug.verify` / `task.test`; `client_request.create` / `.review`, `trash.view` / `.restore`, `reports.view`, `audit.view`, `meeting.manage`, `sprint.manage` are used as written. The database table is the source; `src/lib/permissions.ts` is its typed mirror and a test keeps them identical.

## C. Files and migrations

New migrations, in order. Each only adds or replaces functions, policies, triggers, tables and columns; no table, column or row of anyone's work is removed.

| Migration | Contents |
|---|---|
| `20261207000016_security_fixes.sql` | S1, S4, S7–S12 |
| `20261207000017_five_roles.sql` | Role labels and permissions, assignment-only projects, team rules, trash for admins, workspace creators |
| `20261207000018_client_requests.sql` | Client requests and their discussion |
| `20261207000019_notices_email_eligibility.sql` | Priority, one notice per event, access-change notices, email eligibility and verification |

Data the migrations change: projects set to "workspace-wide" become restricted; the project role "Project Admin" is cleared; the manager's per-project audit permission is withdrawn. Applied to a copy shaped like the live data, every row count stayed the same.

Rollback: there are no down migrations. Take a backup first (`npm run data:report` does not back up; use Supabase's database export). Each file runs inside the single transaction of `supabase/upgrade.sql`, so a failure changes nothing. Reverting after success means restoring the backup and redeploying the previous commit.

Application changes: new pages `requests`, `requests/[requestId]`, `verify-email`; new routes `api/email/verify` and `.../confirm`; new components `access-denied`, `project-summary`, `features/assignments`, `features/requests`, `features/email-address`; new `lib/email/eligibility.ts` and `scripts/admin-grant.ts`; `scripts/test-data*.ts` gained `--everything`. `git status` lists every modified file. No dependency was added. `src/components/dialogs/project-dialog.tsx` lost the visibility field and gained team editing.

## D. Test results

| Check | Result |
|---|---|
| Suite before the work (`57b8e5e`) | 188 of 188 passed |
| Suite now, Node 24.23.0 | 226 of 226 passed |
| `npm run typecheck`, `npm run lint` | Passed |
| `next build` (against a local stand-in address) | Passed |
| Every page requested as 8 identities (about 430 requests) | No server errors; refusals shown as access-denied pages |

The old tests that expected the previous rules were rewritten to the new ones (workspace-wide projects, project roles only narrowing, authors restoring from trash, managers reading the audit log, admins not exporting, an interrupted send being retried).

Run in the browser against the real migrations (a local stand-in for Supabase's API over an in-process Postgres, with row level security in force):

| Scenario | Result |
|---|---|
| Owner adds an unassigned developer to a project from the Members page | Passed |
| Owner adds two people at once from a project's Team tab | Passed |
| Developer opens Roles & permissions; Manager opens Trash; Client opens Members | Passed (access-denied) |
| Manager opens a project they are not on | Passed (record only) |
| Client opens a project they are not on | Passed (not found) |
| Client submits a request; Manager approves with a message; Client sees the answer and an important notice | Passed |
| Requests list at phone width | Passed (no sideways scroll) |
| Notification settings for a developer on no project | **Failed first** (crash introduced by this work), fixed, passed |
| Verification email: request, rate limit, link does nothing until the button, wrong and reused tokens refused | Passed |
| Confirmation redirect | **Failed first** (went to `localhost`), fixed, passed |

**Not tested:** anything against the live Supabase project, real Gmail delivery since this change, a Netlify build or deploy, web push, dark theme on the new screens, keyboard-only and screen-reader use, and a full manual pass of sprint, board, meeting and file workflows in the browser (they are covered only by the database and unit tests). **Blocked:** none. There is no committed browser end-to-end suite; the browser runs above used throwaway scripts.

## E. Security verification

Attempted directly against the database as separate identities (`tests/access.test.ts`, `tests/roles.test.ts`, `tests/platform.test.ts`, `tests/security.test.ts`):

- Developer, QA, Manager, Client and an unrelated account creating a workspace: refused.
- QA or Developer viewing or restoring trash, including by writing the column: refused.
- Client assigning anyone, creating tasks or inviting, before and after an approval: refused.
- Manager of project B editing, staffing or writing to project A: refused.
- Developer reading or writing a project they are not on: nothing returned, writes refused.
- Another workspace reading, writing, or pointing records at this one: refused.
- Anyone writing the Owner role, reopening a revoked invitation, or using a removed admin's invitation: refused.
- Signed-in users calling server-only functions (verification, suppression, workspace grants, the mail queue): permission denied.
- Direct URLs: every restricted page returned the access-denied page for the roles above.

The secret key is used by server routes only (mail delivery, verification). Row level security was not loosened anywhere; the one new read is the project record for managers.

## F. Notifications and email

- Priority: critical (changes to your access), important (assignments, mentions, meetings, reminders, requests), normal, info. Only critical and important show a toast and sound; sound preferences and reduced motion are respected.
- One event produces one notice; a reminder deleted and recreated is not mailed again.
- Mail goes only to an address that completed Supabase's confirmation, an invitation, or the new verification link, and is not reserved, malformed or previously refused. Hand-made accounts keep full use of the app and receive in-app notices.
- A permanent recipient refusal is remembered. A refused SMTP sign-in or an exhausted daily allowance pauses the queue without using up attempts. An interrupted send is marked failed and not repeated automatically.
- Gmail reports bounces to the sender's inbox, which the app does not read: a bad address that Gmail accepts is **not** detected automatically. Verification is what prevents mailing it.
- Templates were rewritten with shorter subjects and plainer text, plus client-request and address-confirmation messages. Supabase dashboard templates were regenerated in `supabase/templates/`.
- Executed against a local fake mail server: dispatch, verification, invitation, client-request and project mail. **No real message has been sent since the rewrite.**
- A notification that fails to be created inside an access change is logged as a database warning and not retried. Email that fails to queue behaves the same way.

## G. What you need to do

1. **Back up** the database in Supabase.
2. **Apply** `supabase/upgrade.sql` (made by `npm run db:bundle -- --from 20261207`) in the SQL editor, and **deploy the new code at the same time**. Neither works properly with the other's old version.
3. **Flush the test data** (permanent). Preview, then run with the code the preview prints:
   - `npm run data:report -- --everything`
   - `npm run data:reset -- --confirm <code> --everything`

   On 4 December the preview listed 2 workspaces (Internal Development, EmpowerED Health), 3 accounts and 3 stored files (a logo and two export archives). The tool writes a copy to `.backups/` first. Audit records are kept; nobody can read them once their workspaces are gone.
4. **Name the first administrator:** sign up in the app, confirm the email, then `npm run admin:grant -- you@yourdomain`. Until then nobody can create a workspace.
5. If you use Supabase's dashboard templates, paste the regenerated ones again.
6. For deployment, set `SUPABASE_SECRET_KEY`, the SMTP variables, `APP_BASE_URL` and `CRON_SECRET` on the host ([setup guide](netlify-and-gmail-setup.md)). The earlier Vercel address no longer serves a deployment and Netlify is not yet verified.
7. If an account's sign-in address cannot receive mail and Supabase's "Secure email change" asks the old address to confirm, change it in the Supabase dashboard, then verify it under Settings → My notifications.

## H. Production readiness

**Not ready to call production-ready.** The code and migrations pass locally, including the tenant-isolation and escalation tests. But the migrations are not applied, nothing has run against the live project or a deployment, and no real email has been delivered since the change. After steps 1–6, a smoke test with real accounts in each of the five roles, one real invitation, one verification message and one file upload and download is the minimum before relying on it.

Known limits that remain: clients cannot comment on tasks or open the reports page (they see progress, milestones and shared work on their project, discuss bugs and requests, and join meetings); QA work uses the bug workflow and QA dashboard, with no separate test-case management; Developers can still create tasks unless the workspace switches that off.
