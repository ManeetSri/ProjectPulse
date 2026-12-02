# ProjectPulse

Multi-workspace Agile project management: projects, sprints, tasks, bugs, meetings, reports and role-based access.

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
| `SUPABASE_SECRET_KEY` | for seeding and push | **no** | Secret (or legacy service_role) key |
| `NEXT_PUBLIC_FIREBASE_API_KEY` | push | yes | Firebase web app config |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | push | yes | " |
| `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` | push | yes | " |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | push | yes | " |
| `NEXT_PUBLIC_FIREBASE_VAPID_KEY` | push | yes | Web Push certificate key pair |
| `FIREBASE_CLIENT_EMAIL` | push | **no** | Service account |
| `FIREBASE_PRIVATE_KEY` | push | **no** | Service account (keep the `\n` escapes) |
| `DEMO_PASSWORD` | no | no | Overrides the demo account password |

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

Optional scheduled reminders: see `supabase/optional/reminders_cron.sql`.

## 5. Firebase configuration (optional push)

1. Create a Firebase project (Spark plan) and add a **Web app**; copy `apiKey`, `projectId`, `messagingSenderId`, `appId`.
2. **Project settings → Cloud Messaging → Web Push certificates**: generate a key pair → `NEXT_PUBLIC_FIREBASE_VAPID_KEY`.
3. **Project settings → Service accounts**: generate a private key → `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`.
4. Set `SUPABASE_SECRET_KEY` too, restart, then enable push under **Settings → My notifications**.

Without these, in-app notifications work and the push panel says it is not set up.

## 6. Demo data

2 workspaces, 3 projects, 7 accounts, 3 sprints, 15 tasks, 10 bugs, 5 meetings.

```bash
npm run seed
```

```bash
npm run seed:remove
```

| Account | Internal Development | Client A |
|---|---|---|
| `owner@demo.projectpulse.test` | Admin (owner) | Admin (owner) |
| `pm@demo.projectpulse.test` | Project Manager | Project Manager |
| `dev@demo.projectpulse.test` | Developer | Developer |
| `dev2@demo.projectpulse.test` | Developer | — |
| `qa@demo.projectpulse.test` | QA Engineer | QA Engineer |
| `client@demo.projectpulse.test` | — | Client |
| `freelancer@demo.projectpulse.test` | Developer | QA Engineer |

Password: the `DEMO_PASSWORD` variable if set, otherwise `DEFAULT_DEMO_PASSWORD` in `scripts/demo-data.ts`. **Set your own `DEMO_PASSWORD` before seeding anything reachable from the internet**, and remove demo data when you are done. Demo workspaces are prefixed `[Demo]` and flagged `is_demo`.

`seed:remove` deletes every workspace owned by a demo account, including ones you created while signed in as one.

## 7. Deploy to Netlify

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

- Every table has Row Level Security. The anonymous role can only look up an invitation by its secret token.
- Field-level rules (who may change which column) and workflow rules are database triggers and functions, so direct API calls are bound by them too.
- Clients cannot read tasks, sprints, internal comments, internal files, unshared meeting notes or activity logs. They see client-visible tasks through a function returning safe columns only.
- Files are in a private bucket; downloads use 60-second signed links issued only if the attachment row is visible to the caller.
- The secret key is used only by the seed script and the server-side push route.

## 9. Tests

```bash
npm test
```

```bash
npm run typecheck
```

Tests run the real migration files on an in-process Postgres (PGlite) with a small stand-in for Supabase's `auth` and `storage` schemas. They cover isolation, roles, invitations, task and bug rules, sprints, client confidentiality, meetings, notifications, storage policies, deletes, demo data and report calculations. They do not replace a smoke test against your real Supabase project.

## 10. Features

- Multiple workspaces per account with a different role in each; create, edit, archive, delete.
- Invitations by link, acceptance, role changes, removal, leaving.
- Projects with client details, members, backlog, workflow settings, activity timeline.
- Sprints: plan, start, pause, complete with carry-forward, history, burndown, velocity.
- Tasks: Kanban (drag and drop), table, my tasks, backlog, sprint board, filters, comments, mentions, files, status history.
- Bugs: full lifecycle with role checks and required comments, list, Kanban, statistics.
- Meetings: calendar, agenda, list, RSVP, minutes, decisions, action items, client sharing.
- Role-specific dashboards, reports with date and project filters, global search (⌘K), quick create.
- In-app notifications with preferences; optional web push.
- Light and dark themes; responsive layout.

## 11. Known limitations and pending integrations

- **No email delivery** from the app: invitation links are copied and sent by you. Only Supabase's account emails are sent.
- **No Google Meet, Zoom or Teams integration**: paste a meeting link. No calendar sync.
- **Reminders** (upcoming meetings, overdue items) are generated when a member opens the workspace, unless you schedule the optional pg_cron job.
- **Push** is delivered right after in-app actions. Reminders created only by cron are not pushed until some user activity triggers delivery.
- **Workflows** can be renamed and task columns hidden; custom stages and custom transition rules are not supported.
- No real-time live updates; pages refresh after your own actions and on navigation (the unread badge polls each minute).
- Attachments are limited to 10 MB each and a fixed list of file types. Files are removed when you delete a task, bug, project or workspace in the app, but not if rows are deleted directly in the database.
- Large workspaces are loaded in full for boards and reports; add server-side pagination if you reach many thousands of items.
- Workspace ownership cannot be transferred from the UI.
- No export (CSV/PDF), time tracking timers, or two-factor authentication.
