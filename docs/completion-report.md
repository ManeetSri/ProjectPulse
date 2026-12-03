# ProjectPulse: completion and role QA report

The blockers listed here were worked on afterwards; their current state is in [blocker-report.md](blocker-report.md). Netlify has since been replaced by Vercel.

Date: 3 December 2026. Statuses used: **PASS**, **FAIL**, **BLOCKED**, **NOT IMPLEMENTED**, **NOT APPLICABLE**.

Evidence codes:

- **B**: exercised in the browser, on a local production build connected to the live Supabase project.
- **D**: automated database test (`npm test`) running the real migrations and policies in an in-process Postgres.
- **C**: command line check (build, HTTP request, bundle scan).

B checks made before migrations 12–13 were applied are marked **B (pre-upgrade)**.

## Summary

| Area | Result |
|---|---|
| Typecheck, production build | PASS (C) |
| Automated tests | PASS, 104 of 104 (D) |
| Browser role checks: Owner, Admin, Project Manager, Developer, QA, Client | PASS for the scenarios listed below (B) |
| The eleven previously unavailable features and three omitted UI items | Implemented. Two depend on outside services for full verification (invitation email, email change confirmation) |
| Invitation email delivery, push delivery, Netlify deployment, screen reader pass, sign-up, password reset, invitation acceptance | BLOCKED (see sections F, G, H) |
| Linting | NOT IMPLEMENTED (no linter is configured in the project) |

## A. Demo authentication

- **Mechanism found:** `scripts/seed.ts` creates the demo accounts with the `DEMO_PASSWORD` environment variable (set in `.env.local`), falling back to a default constant in `scripts/demo-data.ts`. The existing value was not changed or replaced, and is not reproduced here.
- **Seeding:** after `supabase/upgrade.sql` was applied, `npm run seed:remove` and `npm run seed` were run. Before removal, a read-only check showed the project held only the two `[Demo]` workspaces and the demo accounts. The new seed has 8 accounts, including a new Admin account.
- **Sign-in:** all six role sign-ins were typed into the browser by the project owner. The assistant did not type or script the password, because the local app sends it to the hosted Supabase project. PASS (B).
- **Other use of credentials:** the project's server key from `.env.local` was used by the seed script and for read-only lookups of demo record ids. It was not printed.
- **Exposure check:** neither the demo password (environment value or default) nor the Supabase secret key appears in the 46 client bundle files. The password does not appear in `src`, `tests`, `docs`, `supabase`, `README.md` or `.env.example`. PASS (C).

## B. Role verification

The default capability matrix (33 actions × 6 roles), generated from real attempts against the database, is in [role-matrix.md](role-matrix.md). Notable defaults: only the Owner can request a data export or transfer ownership; Project Managers cannot create projects; QA can triage and verify bugs but cannot manage sprints.

| Role | Dashboard and navigation | Permissions enforced | Result |
|---|---|---|---|
| Owner | Full navigation, including export and ownership transfer | Export, member management, audit | PASS (B, D) |
| Admin | Invitations, audit, roles; no export page | Export URL redirects; no role control on the Owner; Owner role not offered in invitations; no ownership transfer | PASS (B, D) |
| Project Manager | Manager widgets; project-level audit | No project creation; invitations URL redirects; workspace-wide audit export 403; own project 200; mismatched workspace and project 403 | PASS (B, D) |
| Developer | Personal work widgets | Invitations, audit and export URLs redirect; audit export 403; roles read-only; no member controls | PASS (B, D) |
| QA | Verification queue, severity and QA widgets | Unassigned project and its task by direct URL: Not found; export and invitations URLs redirect; audit export 403; no sprint creation | PASS (B, D) |
| Client | Shared projects, own reports, shared milestones only | Tasks, reports and audit URLs redirect; internal task and bug by URL: Not found; other workspace refused; internal attachment 404, shared one 200; audit export 403 | PASS (B, D) |

Direct REST calls to the live Supabase API using each role's session token were not made (BLOCKED: it would mean extracting session tokens). Database enforcement is covered by D; the app's own server routes were probed live.

## C and E. Features completed

| Feature | Implemented | Database / backend | Interface | Verification | External dependency |
|---|---|---|---|---|---|
| Avatar upload | Yes | `profiles.avatar_path`, private `avatars` bucket, route `/api/avatars/[id]` | Settings > Profile | PASS (B, D): upload, remove; signed-out 401; public and unsigned storage URLs refused | None |
| Email change | Yes | Supabase Auth, sync trigger | Settings > Password & security | Validation PASS (B), sync PASS (D). Real change with confirmation: BLOCKED | A real mailbox |
| Invitation email | Yes | Route `/api/invitations/email`, send result recorded | Invite dialog, Email column | "Not configured" reporting PASS (B), content escaping PASS (D). Delivery: BLOCKED | `RESEND_API_KEY`, `EMAIL_FROM` |
| Last active | Yes | `member_activity`, updated by `touch_workspace` | Members table and drawer | PASS (B, D) | None |
| Subtasks | Yes | `tasks.parent_id`, one level, same project | Task page, task list | PASS (B, D): create; epic as subtask refused | None |
| Task types | Yes | `tasks.type` | Dialog, list, filter, reports | PASS (B, D) | None |
| Story points | Yes | `tasks.story_points`, sprint snapshot | Task, sprint, reports | PASS (B, D): 8 committed, 3 completed, matching velocity chart | None |
| Milestones | Yes | `milestones` table, `client_milestones` | Project tab, client dashboard | PASS (B, D): create, assign; client sees only the shared one | None |
| Saved views | Yes | `saved_views` | Tasks and bugs | PASS (B on tasks, D): save, apply, default on load, delete. Bugs page uses the same component | None |
| Dashboard customisation | Yes | `dashboard_preferences` | Overview | PASS (B, D): hide, reorder, persist, restore | None |
| Data import | Tasks from CSV | `import_tasks` | Tasks > Import CSV | PASS (B, D): 2 created, 1 duplicate skipped, 2 invalid rows reported | None |
| Whole-workspace restore | **NOT IMPLEMENTED** | Design only, in `import-architecture.md` | – | – | – |
| Bug list related-task column | Yes | Existing relation | Bugs list | PASS (B) | None |
| Report status filter | Yes | Query filters | Reports | PASS (B) | None |
| Dashboard custom date range | Yes | Saved in preferences | Overview | PASS (B, D): invalid range refused, applied range remembered, reset | None |

## D. Previously unverified workflows

| Workflow | Result | Evidence |
|---|---|---|
| Invitations: create, revoke, new link | PASS | B: revoked status shown; after "Create a new link" the old link reads "was revoked" and the new one opens |
| Invitations: expired, reused, wrong email | PASS | D |
| Invitations: acceptance by a new person in the browser | BLOCKED | Needs a new account and a password typed by a person |
| Role change | PASS | B (pre-upgrade): gained and lost permissions shown, persisted, reverted, audited |
| Member removal and restore | PASS | B (pre-upgrade): role and project assignment returned; D: access ends immediately, nothing deleted |
| Files: upload, preview (text, image, PDF), download, rejection, cancel, trash, restore | PASS | B; cancel after upgrade, the rest pre-upgrade. D |
| Data export | PASS | B: ZIP generated and downloaded through a signed link; after upgrade includes milestones and the new task fields; no token hashes, passwords or server keys found in it. D: authorisation and expiry |
| Sprint lifecycle | PASS | B: date validation, add tasks, start, pause, restart, remove a task, complete with carry-over, snapshot |
| Bug lifecycle | PASS | B: Reported (by client), Triaged, Assigned, In Progress, Fixed, Ready for QA, Verified, Closed, Reopened, with required notes. D: Rejected and Duplicate |
| Netlify deployment | BLOCKED | See H |

## F. Authentication and notifications

### Authentication

| Scenario | Result | Evidence |
|---|---|---|
| Sign in (six roles) | PASS | B, typed by the project owner |
| Sign out, then open a protected page | PASS | B: lands on sign-in |
| Signed-out access to 6 protected pages and 9 server routes | PASS | C: pages redirect, routes return 401 |
| Invalid or foreign auth link | PASS | B, C: fixed message (defect fixed, see I) |
| Sign up and email confirmation | BLOCKED | Needs a new account and a real mailbox |
| Password reset | BLOCKED | Needs a real mailbox; demo addresses cannot receive mail |
| Change password, sign out other devices | BLOCKED | Needs a password typed by a person, and a second device |

### Notifications

| Scenario | Result | Evidence |
|---|---|---|
| In-app list, unread count, mark all read | PASS | B |
| Notifications reach the intended person and respect preferences; others cannot read or forge them | PASS | D |
| Push sent only to current members | BLOCKED | Changed in code and reviewed; cannot be exercised until push is configured |
| Push delivery (Firebase) | BLOCKED | Firebase variables are empty. The app says push is not set up. No delivery was tested |
| Invitation email | BLOCKED | No email provider credentials |

## G. Accessibility

| Check | Result | Tool and scope |
|---|---|---|
| Keyboard only | PASS for the flows listed | Browser key events with focus inspection: skip link; new task dialog (focus trap, Escape, focus return); task drawer; command menu; quick-create menu; board card menu; dashboard customisation dialog. Other screens were not walked by keyboard |
| Automated structure scan | PASS | Custom script: no unnamed controls, duplicate ids, images without `alt`, or tables without headers on the pages scanned, one `h1` each |
| Colour contrast | PASS on the pages measured | Custom script, light and dark: bug detail and members pages, after darkening faint text |
| Screen reader | BLOCKED | No screen reader session was run. Nothing here should be read as screen reader verification |
| axe or Lighthouse audit | NOT IMPLEMENTED | Not installed |

## H. Netlify

| Check | Result | Notes |
|---|---|---|
| Local production build | PASS | `npm run build` |
| Configuration file | PASS (review) | `netlify.toml`: `npm run build`, publish `.next`, Node 22 |
| Deployment and runtime behaviour | BLOCKED | No Netlify access from this session, and no deployment was approved |

Before deploying: set the variables in `.env.example` in Netlify; set `NEXT_PUBLIC_SITE_URL` to the site address; add that address to the Supabase Auth redirect URLs (see README); then check sign-in, a file download, and a data export (the export route asks for up to 60 seconds, which should be confirmed against the plan's function limits).

## I. Defects fixed, remaining issues and notes

### Fixed during this pass

1. Failed uploads repeated the file name in the message.
2. A bad auth link showed a raw library error, and the sign-in page would display any text placed in its `error` parameter.
3. The invitation link dialog warned about "unsaved changes" after the invitation had been created.
4. Faint text had low contrast on some surfaces.
5. The skip link added a history entry that could leave a drawer open after closing.
6. Dialogs that load data first left focus on the Close button instead of the first field.
7. Before the database upgrade, export would have requested the unknown "milestones" category.

### Notes to decide on

- Clients can see the names and email addresses of people on projects shared with them, including Admins and the Owner. This is how the current policy is written; confirm it is intended.
- Profile picture links are cached privately by the browser for up to four minutes, so a picture can remain visible in the same browser briefly after sign-out.
- "Pause" returns a sprint to Planned; there is no separate paused state.
- On your first page after signing in, your own "Last active" can read "Not recorded", because it is saved during that visit.
- A default demo password is committed in `scripts/demo-data.ts`. Keep `DEMO_PASSWORD` set, and never seed a project that holds real data.
- Local Node is 20, which `supabase-js` reports as deprecated. Netlify is configured for 22.

### Test data left in the demo workspaces

Created while testing: tasks MOB-11 (subtask), TOOL-4 and TOOL-5 (imported); sprints "QA points sprint" (completed) and "QA pause sprint" (active, empty); milestones "QA portal milestone" and "Internal QA gate"; client bug SHOP-BUG-5; project "QA admin project" (in Trash); revoked test invitations; one export. MOB-BUG-3 was moved to Verified and the Owner's notifications were marked read. To reset:

```bash
npm run seed:remove
```

```bash
npm run seed
```

## J. Files changed

On branch `projectpulse-initial-build`.

- **Migrations (new, additive):** `supabase/migrations/20261204000012_planning.sql`, `20261204000013_personal.sql`. Earlier migrations were not edited.
- **New code:** `src/app/api/avatars/`, `src/app/api/invitations/`, `src/components/avatar.tsx`, `src/components/saved-views.tsx`, `src/components/features/{account,dashboard-layout,import,milestones}.tsx`, `src/lib/{dashboard-prefs,date-range,email-server,invitation-email,sign-out,task-import}.ts`.
- **Changed code:** auth callback and forms; overview, bugs, reports, tasks, project and sprint pages; task, bug, member, file, export, sprint, settings and dashboard components; shared form, chart and shell components; supporting files in `src/lib`.
- **Tests:** new `tests/{roles,planning,features}.test.ts`; updated `tests/seed.test.ts`.
- **Scripts and docs:** `scripts/{seed,demo-data}.ts`, `README.md`, `.env.example`, `docs/{security,import-architecture,role-matrix,completion-report}.md`.

## End-to-end test matrix

| Role | Scenario | Expected | Actual | Result | Evidence | Follow-up |
|---|---|---|---|---|---|---|
| Owner | Change a member's role and revert | Saved and audited | Saved, two audit entries | PASS | B (pre-upgrade) | – |
| Owner | Remove and restore a member | Access ends; restore returns assignments | Role and project returned | PASS | B (pre-upgrade), D | – |
| Owner | Generate and download export | Private ZIP, expiring link | Ready, 24 h expiry, valid ZIP | PASS | B, D | – |
| Owner | Upload, preview, download, trash, restore a file | Works; private | Works; signed-out 401, trashed 404, restored 200 | PASS | B (pre-upgrade) | – |
| Owner | Upload a blocked type and an oversize file | Refused with reason | Refused | PASS | B (pre-upgrade), D | – |
| Owner | Cancel an upload | Nothing stored | "Cancelled", no attachment | PASS | B | – |
| Owner | Full bug workflow | Each step allowed in order | Completed through Reopened | PASS | B (pre-upgrade) | – |
| Owner | Sprint pause, restart, remove task | State and counts update | Planned, Active, 0 tasks | PASS | B | – |
| Owner | Replace an invitation link | Old link stops working | Old revoked, new open | PASS | B | – |
| Owner | Mark notifications read | Count clears | 7 to 0 | PASS | B | – |
| Owner | See last active | Shows signed-in members | Times shown; never signed in: "Not recorded" | PASS | B | – |
| Admin | Open export page | Not available | Redirected | PASS | B, D | – |
| Admin | Export audit log | Allowed | 200 | PASS | B | – |
| Admin | Control the Owner's role | Not possible | No control offered; refused in database | PASS | B, D | – |
| Admin | Create a project, then trash it | Allowed | Created and trashed | PASS | B | – |
| Admin | Invite and revoke | Honest email status | "Not configured, nothing sent"; revoked | PASS | B | Configure email |
| Admin | Triage a client's bug | Allowed | Triaged | PASS | B | – |
| Project Manager | Create a project | Not available | No button; refused in database | PASS | B, D | – |
| Project Manager | Create a milestone and assign a task | Allowed, validated | Created, assigned, persisted | PASS | B, D | – |
| Project Manager | Run a sprint with story points | Snapshot and velocity match | 8 committed, 3 completed | PASS | B, D | – |
| Project Manager | Import CSV with bad rows | Valid rows only, duplicates skipped | 2 created, 1 skipped, 2 invalid | PASS | B, D | – |
| Project Manager | Audit export outside own project | Refused | 403 | PASS | B | – |
| Developer | Open invitations, audit, export | Refused | Redirected; export API 403 | PASS | B | – |
| Developer | Add an epic as a subtask | Refused | "An epic cannot be a subtask" | PASS | B, D | – |
| Developer | Add a subtask | Allowed | MOB-11 created | PASS | B | – |
| Developer | Customise dashboard and date range | Saved per person | Persisted and reset | PASS | B | – |
| Developer | Save, default and delete a view | Applies on load | Applied and deleted | PASS | B | – |
| Developer | Upload and remove a picture | Private to colleagues | Worked; signed-out 401 | PASS | B | – |
| Developer | Change email to the current one | Refused | Message shown | PASS | B | Test a real change |
| QA | Verify a fix | Allowed | MOB-BUG-3 Verified | PASS | B, D | – |
| QA | Open an unassigned project by URL | Refused | Not found | PASS | B, D | – |
| QA | Create a sprint | Not available | No button; refused in database | PASS | B, D | – |
| Client | View milestones | Shared only | Unshared one absent | PASS | B, D | – |
| Client | Report a bug | Allowed, no workflow control | SHOP-BUG-5 filed | PASS | B, D | – |
| Client | Open internal task, bug or workspace by URL | Refused | Not found or no access | PASS | B, D | – |
| Client | Download internal and shared attachments | Only shared | 404 and 200 | PASS | B, D | – |
| Client | See internal comments | Hidden | Only the shared comment shown | PASS | B, D | – |
| Signed out | Open pages and server routes | Refused | Redirect or 401 | PASS | C | – |
| Any | Sign up, reset password, accept invitation | Works end to end | Not run | BLOCKED | – | Person with a real mailbox |
| Any | Receive a push notification | Delivered | Not run | BLOCKED | – | Configure Firebase |
| Any | Use with a screen reader | Operable | Not run | BLOCKED | – | VoiceOver or NVDA session |
| Any | Use the Netlify deployment | Works | Not run | BLOCKED | – | Approve and deploy |
