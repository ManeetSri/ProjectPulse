# ProjectPulse

Agile project management for teams and their clients: projects, sprints, tasks, bugs, meetings, requirements, test cases, reports and client requests, across several workspaces.

**To get it running or deployed, read [SETUP.md](SETUP.md).**

## Architecture

```text
 Browser
    │
    ▼
 Next.js 16 on Netlify ── proxy (session check) · pages · API routes
    │            │
    │            └── server only ──► Gmail SMTP       (email)
    │                            ──► Firebase         (browser push)
    │                            ──► Google Gemini    (AI drafts)
    │                            ──► Zoom             (meeting links)
    ▼
 Supabase ── Auth · Postgres with Row Level Security · private file storage

 Netlify scheduled functions: daily delivery, and meeting retries every 10 minutes
```

| Part | Technology |
|---|---|
| App | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4 |
| Data, sign-in, files | Supabase |
| Forms and validation | React Hook Form, Zod |
| Charts, drag and drop | Recharts, dnd-kit |
| Hosting | Netlify (free plan) |

Hierarchy: **Workspace → Projects → Sprints → Tasks / Bugs / Meetings**.

| Folder | Contents |
|---|---|
| `src/app` | Pages and API routes |
| `src/components` | Interface (`features/` per area, `shell/` for navigation) |
| `src/lib` | Logic: `ai/`, `email/`, `zoom/`, `brand/`, permissions, data loading |
| `supabase/migrations` | The database: tables, rules, functions. Applied in filename order |
| `supabase/templates` | Sign-in email templates for the Supabase dashboard |
| `netlify/functions` | Scheduled jobs |
| `scripts` | Database bundle, first administrator, email and icon tools |
| `brand`, `public` | Logo sources, generated icons and loading animations |
| `tests` | Automated tests |

## Features

- **Workspaces and people:** many workspaces per account, invitations by link or email, removal and restore, ownership transfer.
- **Projects:** visible to assigned people only, project roles, support for multiple client accounts, milestones.
- **Delivery:** sprints (one project each, or one sprint across several), tasks (list or board, with work not yet planned), full bug workflow, requirements with approval, test cases with recorded runs, project documents.
- **Clients:** an admin gives each client either chosen projects or the whole workspace (every project, including later ones), when inviting them or from Members. Clients can submit feature, change, resource and sprint requests with history and files, comment on and accept shared work, are told when it is finished, and report problems with follow-up questions.
- **Meetings:** Zoom links from one central account, recurrence, invitations by email to members and outside guests, requests from Developers and QA, minutes and follow-ups.
- **AI (optional):** drafts and suggestions for planning, requirements, bugs, tests and reports. A person reviews and applies; nothing is saved by itself.
- **Records:** files with visibility levels, audit log, activity, trash and restore, data export (JSON, CSV, ZIP), task import from CSV.
- **Experience:** a Home page that says what needs attention next, a short menu with a bottom bar on phones, forms that show the essentials first, reports, search, in-app, email and push notifications, light, dark and system themes, privacy policy and terms.

## Roles

| Role | Can do |
|---|---|
| Workspace Admin | Manage the workspace, people, projects and settings |
| Project Manager | Run assigned projects: sprints, tasks, requirements, client requests, meetings |
| Developer | Work on assigned projects; request meetings |
| QA | Test cases and runs, bug triage and verification; request meetings |
| Client | See what is shared on their project; send requests and bugs; comment and accept work |

**Workspace Owner** is a designation on top of these (given through *Transfer ownership*), not a sixth role. Only a named administrator, owners and admins can create workspaces. Permissions can be adjusted per workspace within each role's limit.

## Security

- Every rule is enforced in the database (Row Level Security, triggers and checked functions). Hiding a button is never the protection.
- Files are in private buckets and downloaded through links that last 60 seconds.
- The audit log is written by the database and cannot be changed through the app.
- Secret keys are read by the server only and never reach the browser.
- AI reads only what the asking person can already see, has no tools, and its use is switched on per workspace.
- Clients never receive internal notes, estimates, assignees or other projects.

## Run locally

Needs Node.js 24.12 or newer.

```bash
npm install
```

```bash
npm run dev
```

| Command | Purpose |
|---|---|
| `npm test` | Tests against the real migrations in an in-memory Postgres, with local stand-ins for outside services |
| `npm run typecheck`, `npm run lint`, `npm run build` | Checks |
| `npm run db:bundle` | One SQL file of the migrations (`-- --from <date>` for an upgrade) |
| `npm run admin:grant -- <email>` | Allow an account to create workspaces |
| `npm run email:check`, `npm run email:send` | Test the mail settings |
| `npm run email:preview`, `npm run email:templates` | Review emails; rebuild the Supabase templates |
| `npm run icons` | Rebuild logos, icons and animations from `brand/` and `src/lib/brand/paths.json` |

## Known limitations

- Email shows "accepted", not "delivered": bounces arrive in the sending mailbox. A personal Gmail account sends about 500 a day and new mail may be filed as spam.
- Zoom only, hosted by one account: a free account ends meetings at 40 minutes and 100 people. Changes made inside Zoom are not read back, attendance is not tracked, and a repeating series shares one link.
- AI uses Google Gemini only, reads a limited part of large projects and can be wrong.
- Files up to 10 MB, fixed types, no virus scan. Exports up to 50 MB. No whole-workspace import.
- No custom roles or workflow stages, time tracking, two-factor sign-in or live updates of other people's changes.
- Reminders are created when someone opens the workspace unless the optional database job is scheduled.
