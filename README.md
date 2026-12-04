# ProjectPulse

Multi-workspace Agile project management: projects, sprints, tasks, bugs, meetings, reports, granular permissions, audit logs, trash and data export. See [docs/security.md](docs/security.md) and [docs/import-architecture.md](docs/import-architecture.md).

**Platform → Users → Workspaces → Projects → Sprints → Tasks / Bugs / Meetings**

| Concern | Service (free plan) |
|---|---|
| Database, authentication, file storage | Supabase (Postgres + Row Level Security) |
| Hosting (Next.js) | Netlify (Vercel kept as a fallback) |
| Transactional and sign-in email (optional) | Gmail SMTP (Nodemailer) |
| Browser push notifications (optional) | Firebase Cloud Messaging |

Firebase Cloud Storage is deliberately not used: it requires the paid Blaze plan. Files live in Supabase Storage.

Stack: Next.js 16, TypeScript, Tailwind CSS 4, Supabase, Recharts, React Hook Form, Zod, dnd-kit.

---

## 1. Local setup

Requires **Node.js 24.12 or newer** (the Firebase packages require it; `.nvmrc` is set to 24). Older versions may still run with warnings, but are not supported.

```bash
npm install
```

```bash
cp .env.example .env.local
```

Fill in `.env.local` (see below), apply the database migrations, then:

```bash
npm run dev
```

Open http://localhost:3000. Without Supabase variables the app shows a setup page.

## 2. Environment variables

[`.env.example`](.env.example) lists every variable with an explanation, and the [setup guide](docs/netlify-and-gmail-setup.md#environment-variables) says which are secrets. Only the Supabase URL and publishable key are required. `NEXT_PUBLIC_*` values are built into the browser bundle, so rebuild after changing them and never put a secret behind that prefix.

## 3. Database migrations

Migrations are in `supabase/migrations`, applied in filename order:

| File | Contents |
|---|---|
| `…01_schema.sql` | Tables, keys, constraints, indexes |
| `…02_functions.sql` | Permission helpers, integrity triggers, notifications, activity log |
| `…03_rpc.sql` | Transactional operations (invitations, sprint completion, bug workflow, meetings) |
| `…04_security.sql` | Grants and Row Level Security policies |
| `…05_storage.sql` | Private `attachments` bucket and storage policies |
| `…06_meeting_record_ownership.sql` | Participants may amend only their own minutes and action items |
| `…07_permissions_workspaces_projects.sql` | Slugs, logos, Owner role, permission engine, project visibility and project roles |
| `…08_attachments.sql` | Unified attachments, visibility, private buckets, upload protocol |
| `…09_audit.sql` | Append-only structured audit log |
| `…10_soft_delete.sql` | Trash, restore, retention, guarded permanent deletion |
| `…11_export.sql` | Export jobs and the private `exports` bucket |
| `…12_planning.sql` | Task types, story points, subtasks, milestones |
| `…13_personal.sql` | Profile pictures, last active, saved views, dashboard preferences, task import |
| `…14_email_delivery.sql` | Email outbox, delivery status, suppression, email preferences |
| `…15_meeting_invites_client.sql` | Meeting invitations with per-person status; one client per project |
| `…16_security_fixes.sql` | Fixes from the access audit |
| `…17_five_roles.sql` | Five selectable roles, assignment-only projects, who may create workspaces |
| `…18_client_requests.sql` | Client requests and their discussion |
| `…19_notices_email_eligibility.sql` | Notification priority; email only to verified, deliverable addresses |
| `…20_google_meet.sql` | Google Meet scheduling, recurrence, meeting requests, delivery queue |
| `…21_ai.sql` | AI consent per workspace, usage without prompts, limits |
| `…22_delivery_records.sql` | Requirements, test cases and runs, project documents |
| `…23_client_collaboration.sql` | Sprint requests, request history and files, shared work comments and reviews, bug questions |

### Upgrading a database that already runs migrations 01–19

Back up the database first, then:

```bash
npm run db:bundle -- --from 20261208
```

Paste `supabase/upgrade.sql` into Supabase → SQL Editor, run it once, and **deploy the new app code at the same time**: sending a client request needs the new database. It only adds and redefines; existing records are kept.

### Upgrading a database that already runs migrations 01–15

Back up the database first, then build the upgrade, paste `supabase/upgrade.sql` into Supabase → SQL Editor, run it once, and **deploy the new app code at the same time**:

```bash
npm run db:bundle -- --from 20261207
```

Then name the first administrator (an account that already signed up), or nobody without a workspace can create one:

```bash
npm run admin:grant -- you@yourdomain
```

What changes, and how to check it, is in [docs/access-release-report.md](docs/access-release-report.md).

### Upgrading a database that already runs migrations 01–14

```bash
npm run db:bundle -- --from 20261206
```

Paste `supabase/upgrade.sql` into Supabase → SQL Editor and run it once. It only adds. Until it is run, meeting invitation email is not sent and a project's client cannot be chosen.

### Upgrading a database that already runs migrations 01–13

```bash
npm run db:bundle -- --from 20261205
```

Paste `supabase/upgrade.sql` into Supabase → SQL Editor and run it once. It only adds. Until it is run, notification email is not queued and the email preference column is hidden.

### Upgrading a database that already runs migrations 01–11

```bash
npm run db:bundle -- --from 20261204
```

Paste `supabase/upgrade.sql` into Supabase → SQL Editor and run it once. It adds task types, story points, subtasks, milestones, profile pictures, last-active tracking, saved views, dashboard preferences, task import and invitation email status. It only adds: no existing record is removed. Until it is run, the app shows a banner and the new features stay hidden or report that the update is needed. To roll back, restore a database backup taken beforehand; there is no down migration.

### Upgrading a database that already runs migrations 01–06

```bash
npm run db:bundle -- --from 20261203
```

Paste `supabase/upgrade.sql` into Supabase → SQL Editor and run it once. It runs in one transaction, so a failure changes nothing. Existing records are kept: each workspace's creator becomes its Owner, slugs are generated, the old permission toggles become role overrides, and existing files move into the new attachment table (the old tables are kept in the `app` schema). **Deploy the new app code together with the upgrade**: neither works with the other's older version.

**Option A — SQL editor (no tools needed).** Build one file, then paste it into Supabase → SQL Editor and run it once on a new project:

```bash
npm run db:bundle
```

The result is `supabase/all.sql`.

**Option B — Supabase CLI.**

```bash
npx supabase init
```

```bash
npx supabase link --project-ref YOUR_PROJECT_REF
```

```bash
npx supabase db push
```

For later schema changes, add a new numbered file; do not edit applied migrations.

## 4. Supabase configuration

1. Create a project at supabase.com and apply the migrations.
2. **Project Settings → API**: copy the URL, publishable key and secret key into `.env.local`.
3. Set the Site URL, redirect URLs and the Send Email hook as described in the [setup guide](docs/netlify-and-gmail-setup.md#4-sign-up-password-reset-and-email-change). Without the hook, Supabase delivers only to your own organisation's members.
4. Keep **API → Max rows** at its default or higher.
5. Confirmation and password reset links must be opened in the same browser that requested them.

Optional scheduled jobs: `supabase/optional/reminders_cron.sql` (reminders) and `supabase/optional/retention_cron.sql` (automatic purge for workspaces that turn it on).

## 5. Email and push (optional)

Gmail SMTP, with an App Password, sends invitations, meeting invitations with calendar files, notification email and (through Supabase's Send Email hook) sign-up, reset and email-change messages. Firebase Cloud Messaging provides web push. Setup is in the [setup guide](docs/netlify-and-gmail-setup.md). Without them, invitations are shared as links and notifications appear in the app.

```bash
npm run email:preview
```

writes every email template to `.email-preview/` for review.

AI assistance is optional and uses Google Gemini with your own AI Studio key; read [docs/ai-setup.md](docs/ai-setup.md), including the free-tier terms, before enabling it.

## 6. Demo data

2 workspaces, 3 projects, 7 accounts, 3 sprints, 15 tasks, 10 bugs, 5 meetings, 2 files (one internal, one client-visible, on SHOP-BUG-1).

```bash
npm run seed
```

```bash
npm run seed:remove
```

| Account | Internal Development | Client A |
|---|---|---|
| `owner@demo.projectpulse.test` | Workspace Owner | Workspace Owner |
| `admin@demo.projectpulse.test` | Workspace Admin | Workspace Admin |
| `pm@demo.projectpulse.test` | Project Manager | Project Manager |
| `dev@demo.projectpulse.test` | Developer | Developer |
| `dev2@demo.projectpulse.test` | Developer | — |
| `qa@demo.projectpulse.test` | QA | QA |
| `client@demo.projectpulse.test` | — | Client |
| `freelancer@demo.projectpulse.test` | Developer | QA |

Password: the `DEMO_PASSWORD` variable if set, otherwise `DEFAULT_DEMO_PASSWORD` in `scripts/demo-data.ts`. **Set your own `DEMO_PASSWORD` before seeding anything reachable from the internet**, and remove demo data when you are done. Demo workspaces are prefixed `[Demo]` and flagged `is_demo`.

`seed:remove` deletes every workspace owned by a demo account, including ones you created while signed in as one.

## 7. Deploy to Netlify

Follow [docs/netlify-and-gmail-setup.md](docs/netlify-and-gmail-setup.md), section 2. `netlify.toml` sets the build, `.nvmrc` selects Node 24, and `netlify/functions/daily-delivery.mts` runs the daily delivery. `vercel.json` is kept so the Vercel deployment can serve as a fallback until Netlify is verified.

### Free plan limits to watch (check current pricing pages)

- **Supabase**: about 500 MB database and 1 GB files; projects pause after a week without activity; no backups.
- **Netlify**: 300 credits a month, 15 per production deploy; all sites pause when they run out; server functions run in Ohio for up to 60 seconds.
- **Gmail**: about 500 recipients a day on a personal account.
- **Firebase**: Cloud Messaging is free.

## 8. Security model

Summarised in [docs/security.md](docs/security.md): permission engine, row level security by table, file rules, deletion and server routes.

## 9. Tests

```bash
npm test
```

```bash
npm run typecheck
```

```bash
npm run lint
```

Tests run the real migration files on an in-process Postgres (PGlite) with a small stand-in for Supabase's `auth` and `storage` schemas. They cover tenant isolation, the permission engine and escalation attempts, project access, task, bug, sprint and meeting rules, attachment visibility and upload rules, audit entries and immutability, trash, restore and purge, export authorisation and scope, upgrading a populated database, demo data, report maths and export file formats. They do not exercise the real Supabase Storage service (signed URL expiry in particular); smoke-test your project after upgrading.

## 10. Features

- Multiple workspaces per account with a different role in each; slug, logo, switcher with search; archive, trash and restore.
- Five roles (Workspace Admin, Project Manager, Developer, QA, Client) plus workspace ownership, granular permissions with per-workspace overrides, ownership transfer. [Role matrix](docs/role-matrix.md).
- Invitations by link and email; removal (deactivation) and restoration of members. One client per project.
- Projects open to assigned people only, with project roles. Client requests with review, discussion and status.
- Sprints, tasks (Kanban, table, backlog), full bug workflow.
- Meetings on Google Meet through one central account, with recurrence, outside guests, requests from Developers and QA, minutes, decisions and action items. [Setup](docs/google-meet-setup.md).
- Changes appear immediately and are undone if saving fails; optional quiet sounds.
- Private file storage with visibility levels, preview, upload progress and soft delete.
- Audit log with filters, old and new values, pagination and CSV / JSON export; activity timelines.
- Trash with restore, bulk restore, retention settings and guarded permanent deletion.
- Data export to JSON, CSV or ZIP (with files), scoped by project and category.
- Dashboards, reports, search, notifications, optional web push, light and dark themes.
- Requirements, test cases with recorded runs, and project documents.
- Clients collaborate: sprint, feature and change requests, comments and acceptance on shared work, bug follow-up. [Details](docs/client-collaboration.md).
- Optional AI drafts and suggestions that a person reviews before anything is saved. [Setup](docs/ai-setup.md).
- One brand throughout: logo, icons and animated loaders built from the approved artwork with `npm run icons`. [Details](docs/brand.md).
- Public privacy policy (`/privacy`) and terms of use (`/terms`); set the operator, contact and country in `src/lib/legal.ts`.

## 11. Known limitations and pending integrations

- **Email** needs the Gmail SMTP setup. Bounces arrive in the sender's inbox, so the app shows "accepted", not "delivered".
- **Google Meet only**; no Zoom or Teams. Changes made in Google Calendar are not read back.
- **Reminders** are generated when a member opens the workspace unless the optional cron job is scheduled; cron-only reminders are not pushed until some user activity.
- **Workflows**: stages can be renamed and task columns hidden; no custom stages or transitions.
- **Roles** are the built-in ones; their permissions are customisable, but you cannot create new roles.
- **Export** runs inside one server request (the route allows 60 seconds), up to 40 MB of attachments and a 50 MB file. Larger workspaces should export per project. There is no background worker. Import covers **tasks from CSV only**; whole-workspace restore is not built.
- **Audit history** starts when migration 09 is applied; earlier changes only appear in the activity timeline. It is append-only through the API, but a database administrator can still alter it.
- **Files** are limited to 10 MB and a fixed list of types; contents are not virus-scanned and file type is not verified by inspecting bytes.
- Removing queued files after permanent deletion needs `SUPABASE_SECRET_KEY` on the server.
- **Clients** comment only on work shared with them and cannot open the reports page.
- **AI** supports Google Gemini only; it has no memory between requests, reads a bounded part of large projects, and its answers can be wrong.
- Archived workspaces are hidden from roles without archive access (by default only Owner and Admin keep it).
- Large workspaces are loaded in full for boards and reports.
- No live push of other people's changes (a returning tab re-reads after 30 seconds), no time tracking timers or two-factor authentication.
