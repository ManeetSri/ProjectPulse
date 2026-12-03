# UI/UX redesign: delivery report

A product-wide redesign of the existing application. No database migrations, API routes, row level security policies, storage rules or dependencies were changed, so nothing needs to be run in Supabase.

## 1. Architecture found

Next.js 16 App Router, React 19, TypeScript, Tailwind CSS 4, Supabase (Postgres RLS, Auth, Storage), react-hook-form with zod, Recharts, dnd-kit, Lucide. Pages are server components that read with the viewer's session; client components write through Supabase, and the database enforces permissions. `public.my_access` drives what the interface offers. That model is unchanged.

## 2. Screens: audit and result

Every route was reviewed and redesigned.

| Area | Routes | Browser check |
|---|---|---|
| Dashboard (owner, client, developer, QA variants) | `overview` | owner, client |
| My work, notifications, activity | `my-work`, `notifications`, `activity` (new) | notifications, activity |
| Workspaces | `/workspaces`, switcher, create | list, switching |
| Projects | `projects`, `projects/[id]` and its sections | list, grid, overview |
| Tasks | `tasks` (new), `backlog` (new), `board`, `tasks/[id]`, side drawer (new) | list, board, drawer, full page |
| Sprints | `sprints`, `sprints/[id]` | list, detail |
| Bugs | `bugs`, `bugs/[id]` | list, detail, one workflow step |
| Meetings | `meetings`, `calendar` (new route), `meetings/[id]` | list, month, week, detail |
| People | `team`, `invitations` (new), `roles` (new) | members, member drawer, invitations (empty), roles |
| Insights | `reports`, `audit` | reports (bugs tab), audit |
| Administration | `settings`, `export`, `trash` | general, appearance, export form, trash |
| Account and entry | sign-in, sign-up, password reset, invitation, setup, error and not-found pages | sign-in only |

Old links still work: `board?view=table|backlog`, `meetings?view=calendar|agenda`, `settings?tab=members|roles` redirect to the new pages.

## 3. Design system

- Tokens for both themes in `src/app/globals.css`, starting from the supplied palette. Muted text was adjusted to keep 4.5:1 contrast. Chart colours were checked with a colour-blindness validator against both surfaces.
- Shared components: `ui.tsx` (buttons, badges, priority and severity indicators, panels, metric strip, progress, bar list, avatars, tabs, empty states, property rows), `data-table.tsx` (sorting, pagination, row navigation, phone card layout), `toolbar.tsx` (search, selects, filter popover, active filter chips, segmented control), `menu.tsx` (popover, menu with arrow keys, tooltip), `feedback.tsx` (dialog, drawer, command and navigation variants, confirm, prompt, toasts, unsaved-changes guard), `form.tsx` (sections, required markers, inline errors, searchable checklists).
- Font: the existing system stack, with Inter used when installed. No web font was added.

## 4. Application shell

Grouped, collapsible sidebar with workspace switcher and account menu; icon rail with tooltips (default below 1100px); mobile drawer; breadcrumbs; search and command menu (Cmd/Ctrl+K) covering projects, tasks, bugs, meetings, members, workspaces, creation and navigation; quick create; notification panel; theme menu.

## 5. Dashboard

Managers: ten metrics, project table with search and status filter, task tabs, status distribution, sprints, bugs, severity, verification queue, team workload, meetings, deadlines, activity. Developers: own work, assigned bugs, current sprint, deadlines, own activity. QA: verification queue, reopened and severe bugs, testing tasks. Clients: shared projects, shared work items, own reports, updates, meetings. Project and period (7, 30, 90 days) selectors and refresh. Comparisons appear only where timestamps support them.

## 6. Themes and responsiveness

Light, Dark and System, saved to the profile, applied before first paint, and following the operating system while "System" is selected. Checked at 1440px, 768px and 375px; no horizontal page overflow on the screens measured. Tables become card lists on phones.

## 7. Role-based interface

Navigation, tabs, actions and menus follow the permissions the database returns. As a client, direct visits to `tasks` and `roles` redirected away.

## 8. Behaviour preserved

Reads and writes use the same tables and functions. Verified in the browser against the live project: status change in the drawer, drag and drop and menu moves on the board, task create, move to trash, restore, delete, one bug workflow step, unsaved-changes prompt, theme saving, workspace switching, search.

## 9. Not available (needs backend or product work)

Avatar upload, changing the sign-in email, sending invitation emails, "last active", subtasks, parent tasks and task types, story points, milestones, team capacity, saved views, dashboard customisation, custom date range on the dashboard, rich text, report-specific export (the workspace export covers data), data import, an in-app help centre (a keyboard shortcut list is provided), a logo field while creating a workspace (set it in settings).

Also not built: a "related task" column in the bug list (shown on the bug page) and a status filter in reports.

## 10. Files

Rewritten or restyled: everything under `src/components` and most pages under `src/app`. New: `components/{menu,toolbar,data-table,settings-nav,record-drawer,time-ago,notification-meta}`, `components/shell/*` (replaces `shell.tsx`), `components/features/{dashboard,roles,history-panel}`, `lib/{task-data,task-list,meeting-data,project-rows}.ts`, routes `tasks`, `backlog`, `calendar`, `activity`, `invitations`, `roles` and `@drawer`.

## 11. Checks

| Check | Result |
|---|---|
| `npm run typecheck` | passes |
| `npm test` | 71 of 71 pass |
| `npm run build` | passes |
| Lint | the project has no lint script; none was run |
| Browser console, production build | no React errors on the pages checked |

Found and fixed during browser testing: the Tasks and Bugs pages crashed because server pages read constants from client modules (the build did not catch it); relative times caused a hydration mismatch.

## 12. Not verified

- Developer, QA and project manager accounts with the new interface.
- In the new interface: file upload, preview and drag-and-drop; generating and downloading an export; inviting, role and permission changes, member removal; completing a sprint; most bug transitions; sign-up, password reset and invitation acceptance; push notifications.
- A screen reader pass and a full keyboard-only pass.
- Netlify deployment.

The development server crashed once with an internal Turbopack panic after many live edits. The production build ran without it.

## 13. Other limitations

- Lists load all rows the viewer may read and paginate in the browser, as before. Very large workspaces would benefit from server-side pagination.
- Testing changed demo data: tasks MOB-5 and MOB-7 were moved and moved back, bug TOOL-BUG-1 is now Triaged, and the throwaway task TOOL-4 is in trash. `npm run seed:remove` then `npm run seed` resets it.
