# ProjectPulse

Agile project management for teams and their clients: projects, sprints, tasks, bugs, meetings, requirements, test cases, reports and client requests, across several workspaces.

**To set it up, deploy it or release a change, read [SETUP.md](SETUP.md).**

## What you need

- Node.js 24.12 or newer, and npm.
- A [Supabase](https://supabase.com) project (database, sign-in and files).
- Optional, each switched on by its own settings: a Gmail account with an App Password (email), a Zoom Server-to-Server app (meetings), a Firebase project (push notifications), a Google Gemini key (AI drafts).

The app runs without any of the optional services; the related buttons say they are not set up.

## Run locally

1. Install the packages:

```bash
npm install
```

2. Copy the example settings, then fill in at least the Supabase address and keys. Keep `EMAIL_ENABLED=false` unless you are testing email.

```bash
cp .env.example .env.local
```

3. On a new Supabase project, create the database (see [SETUP.md](SETUP.md#1-database)).

4. Start the app at http://localhost:3000:

```bash
npm run dev
```

[`.env.example`](.env.example) explains every setting. `.env.local` is ignored by git; never commit real values.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm run build`, `npm start` | Production build, and run it |
| `npm test` | Tests against the real migrations in an in-memory Postgres, with local stand-ins for outside services |
| `npm run typecheck`, `npm run lint` | Type and code checks |
| `npm run db:bundle` | One SQL file of the migrations (`-- --from <date>` for an upgrade) |
| `npm run admin:grant -- <email>` | Allow an account to create workspaces |
| `npm run email:check`, `npm run email:send` | Check the mail settings; send one test message |
| `npm run email:preview`, `npm run email:templates` | Review the emails; rebuild the Supabase templates |
| `npm run icons` | Rebuild logos, icons and animations from `brand/` and `src/lib/brand/paths.json` |

Before a release, `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` must all pass.

## Architecture

```text
 Browser ── reads and writes with the person's own token ──────────────┐
    │ pages                                                           │
    ▼                                                                 │
 Next.js 16 on Netlify ── proxy (sign-in check) · pages · API routes  │
    │            │                                                    │
    │            └── server only ──► Gmail SMTP     (email)           │
    │                            ──► Firebase       (browser push)    │
    │                            ──► Google Gemini  (AI drafts)       │
    │                            ──► Zoom           (meeting links)   │
    ▼                                                                 ▼
 Supabase: Auth · Postgres with Row Level Security · private file storage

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
| `src/components` | Interface (`features/` per area, `shell/` for navigation, `kanban.tsx` for boards) |
| `src/lib` | Logic: permissions, data loading, board moves (`boards.ts`), `ai/`, `email/`, `zoom/`, `brand/` |
| `supabase/migrations` | The database: tables, rules, functions. Applied in filename order; never edit one already applied |
| `supabase/templates` | Sign-in email templates for the Supabase dashboard |
| `supabase/optional` | Scheduled database jobs you may switch on |
| `netlify/functions` | Scheduled jobs |
| `scripts` | Database bundle, first administrator, email and icon tools |
| `brand`, `public` | Logo sources, generated icons and loading animations |
| `tests` | Automated tests |

Decisions worth keeping in mind:

- **Permissions are decided in the database.** `src/lib/permissions.ts` and `src/lib/boards.ts` only decide what to show.
- **Boards by default** for anything that moves through stages. Dragging is a shortcut; every move is also in the card's menu.
- **One meeting provider (Zoom) and one email provider (Gmail SMTP).**
- **Netlify, not Cloudflare Workers Free.** Measured on 10 December 2026: signed-in pages needed 13–21 ms of processing, above the free plan's 10 ms limit. Moving would need Cloudflare's paid plan, plus changes to email, push and the scheduled jobs.

## Features

- **Workspaces and people:** many workspaces per account, invitations by link or email, removal and restore, ownership transfer.
- **Projects:** visible to assigned people only, project roles, support for multiple client accounts, milestones.
- **Delivery:** sprints (one project each, or one sprint across several), task boards with a table view and work not yet planned, full bug workflow, requirements with approval, test cases with recorded runs, project documents.
- **Clients:** an admin gives each client either chosen projects or the whole workspace (every project, including later ones), when inviting them or from Members. Clients can submit feature, change, resource and sprint requests with history and files, comment on and accept shared work, are told when it is finished, and report problems with follow-up questions.
- **Meetings:** Zoom links from one central account, recurrence, invitations by email to members and outside guests, requests from Developers and QA, minutes and follow-ups.
- **AI (optional):** drafts and suggestions for planning, requirements, bugs, tests and reports. A person reviews and applies; nothing is saved by itself.
- **Records:** files with visibility levels, audit log, activity, trash and restore, data export (JSON, CSV, ZIP), task import from CSV.
- **Experience:** a Home page for each role that says what needs attention, a bottom bar on phones, forms that show the essentials first, reports, search, in-app, email and push notifications, light, dark and system themes, privacy policy and terms.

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

## Known limitations

- Email shows "accepted", not "delivered": bounces arrive in the sending mailbox. A personal Gmail account sends about 500 a day and new mail may be filed as spam.
- Zoom only, hosted by one account: a free account ends meetings at 40 minutes and 100 people. Changes made inside Zoom are not read back, attendance is not tracked, and a repeating series shares one link.
- AI uses Google Gemini only, reads a limited part of large projects and can be wrong.
- Files up to 10 MB, fixed types, no virus scan. Exports up to 50 MB. No whole-workspace import.
- No custom roles or workflow stages, time tracking, two-factor sign-in or live updates of other people's changes.
- Tasks have no "blocked" state, milestones have no owner, and cards cannot be reordered within a column.
- Lists and boards load every record they cover (a board draws 20 cards per column at first). Very large workspaces will need server-side paging.
- There are no end-to-end browser tests.
- Reminders are created when someone opens the workspace unless the optional database job is scheduled.
