# System audit: roles, access, notifications and email

What was done about each finding is in [access-release-report.md](access-release-report.md).

Date: 4 December 2026. Baseline commit `57b8e5e`; the existing suite passed (188 of 188) before any change. Findings come from reading the final database definitions, probing them on an in-process Postgres with a stand-in for Supabase, reproducing flows in a browser against a stand-in, and a read-only snapshot of the live project. Nothing in the live project was changed.

## Root causes of the reported problems

### The owner could not assign members to a project

Not a permission or database block: on the real migrations an owner can add members, and the Members tab of a project sends a request the database accepts. What gets in the way:

1. Assignment exists **only** on a project's *Members* tab, the eleventh of twelve tabs, which can sit off-screen in a narrow window. The workspace *Members* page shows each person's project access with no way to change it, and *Edit project* hides member selection once the project exists.
2. Invitations carry only the projects ticked when they were created. In the live workspace both invitations were created three minutes **before** the project existed, so both people joined with no project, and nothing says so afterwards. The next recorded action was a role change from the Members page.

No failed attempt is recorded, so what appeared on screen at the time is not known.

### Baseless email to the workspace owner

The owner account was created by hand and auto-confirmed: no confirmation email was ever sent to that address. The app treats "confirmed" as "deliverable", queues a welcome and a "member joined" message for it, and has no way to learn that an address bounces. Nothing checks eligibility at send time; the table that should hold bad addresses is never written.

## Findings

| # | Severity | Finding |
|---|---|---|
| S1 | **Critical** | A signed-in user of any workspace can point an action item at another tenant's project: their text then appears in that project's activity timeline, and the foreign project's name can be read through trash. Needs the project's id. Confirmed by probe |
| S2 | High | Everyone, including Developer, QA, Client and unassigned PM, can create a workspace and own it; the screens offer it to all |
| S3 | High | "Workspace-wide" projects give unassigned PMs, Developers and QA write access (tasks, bug triage, uploads, comments) |
| S4 | High | An invitation is not rechecked when accepted, so a removed administrator can return through one they sent earlier; a revoked invitation can be un-revoked |
| S5 | High | Developers and QA can open Roles & permissions and Trash, which are also in their sidebar |
| S6 | Medium | An assigned PM can add or remove administrators, other PMs and clients on the project |
| S7 | Medium | Any user can write arbitrary audit entries against another tenant's project through the audit-export record |
| S8 | Medium | Authors can restore files and comments a manager removed; a meeting organiser keeps delete rights after losing access |
| S9 | Medium | "Owner" is an ordinary role value: an owner can assign it to anyone, even a client, by direct update, and the screens list it as a choice |
| S10 | Medium | Anyone permitted to export can download another person's export, including the owner's |
| S11 | Low | Removed members still read their old notifications; PM audit and role overrides can widen beyond intent |
| S12 | Low | Trying to add a second client to a project replies with the current client's name even to someone with no rights on that project |
| M1 | Missing | PMs cannot view restricted projects they are not on (required: view information only) |
| M2 | Missing | No client request workflow; clients cannot reach reports or discuss tasks |
| M3 | Missing | No access-denied page: refusals redirect silently or fall back to another tab |
| D1 | Medium | Two overlapping role sets (workspace roles and project roles) with different meanings under the same names |
| N1 | Medium | Duplicate notifications (a status change with a comment sends two; QA assignees get two); no notice for role changes, ownership transfer, project removal or restore |
| N2 | Medium | No priority levels; the bell list is ungrouped; "added to project" is filed under Other |
| E1 | High | No verification or deliverability check before sending; bounces and permanent refusals are not remembered |
| E2 | High | A refused SMTP sign-in marks every waiting message permanently failed |
| E3 | Medium | Deleting a reminder lets it be recreated and emailed again; stuck rows are re-sent; editing a meeting re-queues permanently failed attendees; meeting email ignores a workspace mute |
| E4 | Medium | Only 20 queued emails go out per run |
| E5 | Low | Template wording is generic and repetitive |
| U1 | Medium | Edit project changes visibility and replaces the client without confirmation |

Working as found: tenant isolation for ordinary reads, project management limited to assigned PMs on restricted projects, private files, secret key never steerable by a request, append-only audit, invitation rank limits.

## Plan

1. **Security fixes** (S1, S4, S6–S11) in a new additive migration, each with a test that fails before it.
2. **Five roles.** Selectable: Workspace Admin, Project Manager, Developer, QA, Client. Ownership stays stored as it is today (no data conversion) but stops being selectable and changes only through *Transfer ownership*. Project assignments offer the same names; the older project roles stay readable and are no longer offered.
3. **One permission source** in the database, with one typed mirror for the screens.
4. **Assignment** from the project, the Members page and Edit project, with a notice for people on no project.
5. **Client requests** with statuses Pending, Under review, Approved, Rejected, Completed; approval grants no permission.
6. **Navigation and routes** driven by the same permissions, with an access-denied page.
7. **Notifications** with priority, grouping and one notice per event; **email** only to verified, deliverable addresses, with permanent and temporary failures separated.
8. Role-by-role tests on the real migrations, then browser checks.

Nothing is deleted. New migrations are applied to the live database only when you run them.

## Conflicts that need a decision

- **Creating workspaces.** Restricting it to administrators leaves a brand-new sign-up, who has no role anywhere, unable to start.
- **Workspace-wide projects.** The setting exists to let the whole internal team work without assignment; the new rules allow Developers and QA only where assigned.
- **Developers creating tasks.** The new list of Developer permissions does not mention it; it works today and can be switched off per workspace. It is kept.
- **Deleting a workspace** stays an owner action, as the ownership boundary.
