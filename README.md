# ProjectPulse

Multi-workspace Agile project management: projects, sprints, tasks, bugs, meetings, reports, granular permissions, audit logs, trash and data export. See [docs/security.md](docs/security.md) and [docs/import-architecture.md](docs/import-architecture.md).

**Platform → Users → Workspaces → Projects → Sprints → Tasks / Bugs / Meetings**

| Concern | Service (free plan) |
|---|---|
| Database, authentication, file storage | Supabase (Postgres + Row Level Security) |
| Hosting (Next.js) | Netlify |
| Browser push notifications (optional) | Firebase Cloud Messaging |

Firebase Cloud Storage is deliberately not used: it requires the paid Blaze plan. Files live in Supabase Storage.

Stack: Next.js 16, TypeScript, Tailwind CSS 4, Supabase, Recharts, React Hook Form, Zod, dnd-kit.

---

## 1. Local setup

Requires Node.js 20.19 or newer (22 recommended; Supabase has deprecated Node 20).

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

| Variable | Required | Exposed to browser | Purpose |
|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | yes | yes | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | yes | yes | Publishable (or legacy anon) key |
| `SUPABASE_SECRET_KEY` | for seeding, push and file cleanup | **no** | Secret (or legacy service_role) key |
| `NEXT_PUBLIC_FIREBASE_API_KEY` | push | yes | Firebase web app config |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | push | yes | " |
| `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` | push | yes | " |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | push | yes | " |
| `NEXT_PUBLIC_FIREBASE_VAPID_KEY` | push | yes | Web Push certificate key pair |
| `FIREBASE_CLIENT_EMAIL` | push | **no** | Service account |
| `FIREBASE_PRIVATE_KEY` | push | **no** | Service account (keep the `\n` escapes) |
| `DEMO_PASSWORD` | no | no | Overrides the demo account password |
| `RESEND_API_KEY` | no | no | Invitation email (server only) |
| `EMAIL_FROM` | no | no | Verified sender address for invitation email |

`NEXT_PUBLIC_*` values are built into the app, so rebuild after changing them. Never put a secret behind that prefix.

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
3. **Authentication → URL Configuration**
   - Site URL: your app URL (`http://localhost:3000` locally, your Netlify URL in production).
   - Redirect URLs: add `http://localhost:3000/auth/callback**` and `https://YOUR-SITE.netlify.app/auth/callback**`.
4. **Authentication → Providers → Email**
   - Supabase's built-in email sender is intended for testing and is tightly rate limited. For real teams, configure custom SMTP.
   - Alternatively turn "Confirm email" off. Sign-up is then immediate, but anyone holding an invitation link could register the invited address, so share links privately.
5. Keep **API → Max rows** at its default or higher.
6. Password reset links must be opened in the same browser that requested them.

Optional scheduled jobs: `supabase/optional/reminders_cron.sql` (reminders) and `supabase/optional/retention_cron.sql` (automatic purge for workspaces that turn it on).

## 5. Firebase configuration (optional push)

1. Create a Firebase project (Spark plan) and add a **Web app**; copy `apiKey`, `projectId`, `messagingSenderId`, `appId`.
2. **Project settings → Cloud Messaging → Web Push certificates**: generate a key pair → `NEXT_PUBLIC_FIREBASE_VAPID_KEY`.
3. **Project settings → Service accounts**: generate a private key → `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`.
4. Set `SUPABASE_SECRET_KEY` too, restart, then enable push under **Settings → My notifications**.

Without these, in-app notifications work and the push panel says it is not set up.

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
| `admin@demo.projectpulse.test` | Admin | Admin |
| `pm@demo.projectpulse.test` | Project Manager | Project Manager |
| `dev@demo.projectpulse.test` | Developer | Developer |
| `dev2@demo.projectpulse.test` | Developer | — |
| `qa@demo.projectpulse.test` | QA Engineer | QA Engineer |
| `client@demo.projectpulse.test` | — | Client |
| `freelancer@demo.projectpulse.test` | Developer | QA Engineer |

Password: the `DEMO_PASSWORD` variable if set, otherwise `DEFAULT_DEMO_PASSWORD` in `scripts/demo-data.ts`. **Set your own `DEMO_PASSWORD` before seeding anything reachable from the internet**, and remove demo data when you are done. Demo workspaces are prefixed `[Demo]` and flagged `is_demo`.

`seed:remove` deletes every workspace owned by a demo account, including ones you created while signed in as one.

## 7. Deploy to Netlify

Also required in Supabase → Authentication → URL Configuration: set **Site URL** to the deployed address and add `https://<site>/auth/callback` to the redirect URLs (sign-up confirmation, password reset and email change use it). Set `NEXT_PUBLIC_SITE_URL` to the same address; invitation emails link to it.

Optional invitation email: create a free Resend account, verify a sending domain, and set `RESEND_API_KEY` and `EMAIL_FROM` (server only). Sign-up and password emails are sent by Supabase itself; its built-in sender is rate limited, so configure custom SMTP before real use.

1. Push the repository to GitHub, GitLab or Bitbucket.
2. In Netlify: **Add new site → Import an existing project**. `netlify.toml` already sets the build command and Node version; the Next.js runtime is added automatically.
3. **Site configuration → Environment variables**: add the variables from section 2. Mark `SUPABASE_SECRET_KEY` and `FIREBASE_PRIVATE_KEY` as secret. Netlify functions cap total environment variable size at about 4 KB, so add only what you use.
4. Deploy, then add the site URL to Supabase (section 4, step 3).
5. If the build stops on secrets scanning for a public Firebase key, add that value to `SECRETS_SCAN_SMART_DETECTION_OMIT_VALUES`.

### Free plan limits to watch (check current pricing pages)

- **Supabase**: about 500 MB database and 1 GB files; projects pause after a week without activity; no backups.
- **Netlify**: a monthly credit allowance (300 at time of writing); production deploys, bandwidth and compute consume it, and sites pause when it runs out.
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

Tests run the real migration files on an in-process Postgres (PGlite) with a small stand-in for Supabase's `auth` and `storage` schemas. They cover tenant isolation, the permission engine and escalation attempts, project access, task, bug, sprint and meeting rules, attachment visibility and upload rules, audit entries and immutability, trash, restore and purge, export authorisation and scope, upgrading a populated database, demo data, report maths and export file formats. They do not exercise the real Supabase Storage service (signed URL expiry in particular); smoke-test your project after upgrading.

## 10. Features

- Multiple workspaces per account with a different role in each; slug, logo, switcher with search; archive, trash and restore.
- Six roles (Owner, Admin, Project Manager, Developer, QA, Client), granular permissions with per-workspace overrides, ownership transfer.
- Invitations by link; removal (deactivation) and restoration of members.
- Restricted or workspace-wide projects with project roles.
- Sprints, tasks (Kanban, table, backlog), full bug workflow, meetings with minutes, decisions and action items.
- Private file storage with visibility levels, preview, upload progress and soft delete.
- Audit log with filters, old and new values, pagination and CSV / JSON export; activity timelines.
- Trash with restore, bulk restore, retention settings and guarded permanent deletion.
- Data export to JSON, CSV or ZIP (with files), scoped by project and category.
- Dashboards, reports, search, notifications, optional web push, light and dark themes.

## 11. Known limitations and pending integrations

- **No email delivery** from the app: invitation links are copied and sent by you.
- **No Google Meet, Zoom or Teams integration**: paste a meeting link.
- **Reminders** are generated when a member opens the workspace unless the optional cron job is scheduled; cron-only reminders are not pushed until some user activity.
- **Workflows**: stages can be renamed and task columns hidden; no custom stages or transitions.
- **Roles** are the six built-in ones; their permissions are customisable, but you cannot create new roles.
- **Export** runs inside one server request (about 60 seconds on Netlify), up to 40 MB of attachments and a 50 MB file. Larger workspaces should export per project. There is no background worker. Import covers **tasks from CSV only**; whole-workspace restore is not built.
- **Audit history** starts when migration 09 is applied; earlier changes only appear in the activity timeline. It is append-only through the API, but a database administrator can still alter it.
- **Files** are limited to 10 MB and a fixed list of types; contents are not virus-scanned and file type is not verified by inspecting bytes.
- Removing queued files after permanent deletion needs `SUPABASE_SECRET_KEY` on the server.
- Archived workspaces are hidden from roles without archive access (by default only Owner and Admin keep it).
- Large workspaces are loaded in full for boards and reports.
- No real-time updates, time tracking timers or two-factor authentication.
