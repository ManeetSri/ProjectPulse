# Security model

Every rule below is enforced in Postgres (row level security, triggers and `security definer` functions) or Supabase Storage policies. The interface only hides what the database would refuse.

## Permission engine

`my_access(workspace)` tells the app what to show; `app.role_has`, `app.has_perm` and `app.has_project_perm` decide.

1. **Membership first.** `app.role_of` is null for non-members, removed members, trashed workspaces, and archived workspaces unless the role holds `workspace.view_archived`.
2. **Role permissions.** Defaults in `role_permissions`, per-workspace overrides in `workspace_role_permissions`. The owner holds everything. Each permission has a minimum role rank that no override can go below (clients can never receive internal or management permissions).
3. **Project access.** `project.access_all` (owner, admin) or an explicit `project_members` row. `project.view_all` (managers) shows the project record of other projects and nothing inside it.
4. **Project role.** Where set (Project Manager, Developer, QA), it decides the person's permissions on that project. Only admins make someone a project manager; managers add and remove developers and QA on their own projects.

Workspaces are created only by active owners and admins and by accounts the operator grants. Restoring from trash needs `trash.restore`.

Escalation guards: ownership is given only through *Transfer ownership*; an invitation is rechecked against its sender when accepted; nobody changes someone ranked above them or grants a higher role than their own; overrides apply only to roles below the editor's, and only with permissions the editor holds; a workspace always keeps one active owner.

## Row level security by table

| Tables | Read | Write |
|---|---|---|
| workspaces | members | `workspace.update` / `workspace.archive`; delete only through trash functions |
| workspace_members | team; clients see people they share work with | role changes with `workspace.manage_roles`; removal and restore through functions |
| workspace_invitations | `workspace.manage_members` | functions; revoke |
| permission catalogue, overrides | signed-in / members | `set_role_permission` only |
| projects, project_members | `project.view` | `project.update`, `project.manage_members`, `project.manage_access` |
| sprints, tasks, comments, history | `internal.view` (team) and not deleted | per-field rules in triggers |
| bugs, bug comments | team, or the client who reported it / client-visible; internal comments team only | workflow only through `transition_bug` |
| meetings, notes, action items | invited or project team; clients see shared records only | organiser / managers; participants amend only their own |
| attachments, attachment_access | parent record **and** visibility | upload protocol functions only |
| google_connection, google_oauth_states, meeting_sync | server only; Google tokens are stored encrypted | server only |
| meeting_series, meeting_guests | people who may schedule that meeting | functions only |
| meeting_requests | the requester and the project's reviewers | functions only |
| client_requests, their comments | the requesting client and the project's reviewers; internal notes reviewers only | functions only |
| email_status, workspace_creators | server only | server and operator |
| audit_logs | `audit.view` (admins and owners) | database triggers only; updates, deletes and truncation raise for every role |
| retention_settings | team | `set_retention` |
| export_jobs | `workspace.export` | export functions only |
| notifications, preferences, push tokens | the owner of the row | the owner of the row |
| milestones | team on the project; clients only through `client_milestones` (counts, shared ones) | `sprint.manage`; no delete |
| member_activity | your own row, or `workspace.manage_members` | `touch_workspace` only |
| saved_views, dashboard_preferences | the author, while a member | the author |
| email_outbox, email_suppressions, email_events | the server only (secret key) | database triggers and the server |

The anonymous role has no table privileges and can execute only `get_invitation`.

## Files

- Profile pictures live in the private `avatars` bucket: written only into your own folder, readable by people you share a workspace with.
- All buckets are private: `workspace-assets`, `project-attachments`, `task-attachments`, `bug-attachments`, `meeting-attachments`, `exports`, and `attachments` (files uploaded before this version).
- Uploads: `begin_upload` validates permission, type, extension, size and visibility and reserves a unique path; storage accepts only that path from that user; `finalize_upload` confirms it. No update policy exists, so nothing can be overwritten.
- Downloads: the app route asks for a 60-second signed URL; storage issues it only if the caller passes the attachment's parent and visibility checks.
- Visibility: *Workspace internal* (workspace documents), *Project members*, *Client visible*, *Private* (uploader plus named people, not even owners). Team uploads default to the most restrictive option; only people with `attachments.manage` (or bug triage, on bugs) can expose a file to clients.
- A signed URL already issued stays usable until it expires (60 seconds), even if access is revoked in that interval.

## Deletion

API users have no `DELETE` privilege on important records. `soft_delete` / `restore_record` check one rule (`app.can_trash`). `purge_record` and `purge_workspace` additionally need `records.purge` (or ownership), an elapsed recovery window and typed confirmation. Queued files are removed by the server with the secret key, after reading the queue as the user.

## Server routes

Routes under `src/app/api` act with the caller's session, so policies apply. Invitation email takes only the link token; recipient and content come from rows the caller may read, and the link uses the configured site address. Meeting invitation email takes only a meeting id, is refused unless the caller may edit that meeting, and each calendar file lists only the person it is sent to and the organizer. The secret key is used on the server for push and email delivery, recording delivery events, and removal of queued files; before anything is sent, membership and preferences are checked again and every record lookup is pinned to the notification's workspace. State-changing routes reject cross-origin requests.

Two routes have no session and carry their own secret: `/api/auth/email-hook` (Supabase's Send Email hook; each request is checked against `SUPABASE_SEND_EMAIL_HOOK_SECRET` with a five-minute timestamp window, and each message is sent once) and `/api/cron/deliver` (`CRON_SECRET`). The push test route sends fixed text to the caller's own devices only. Provider keys are never given a `NEXT_PUBLIC_` name, and email logs hold no addresses, links or tokens.

## Email

SMTP settings are read only by server code. The sender comes from the environment; no request can set a sender, recipient or content. Invitation email requires the caller to be able to read that invitation and is limited per person, per workspace (30 an hour) and per address (5 a day), counted from the outbox. Meeting email requires permission to edit the meeting, and requests and retries are slowed. The per-person limits live in each server instance's memory. Failure messages are the application's own wording, and logs hold no password, address, subject, body or token. STARTTLS is required outside this computer.

## Sessions

The proxy asks Supabase Auth to confirm the session on every request, which is what notices a revoked session. Server rendering then verifies the same token's signature locally instead of asking a second time. Data access is unchanged: every query still carries the user's token and is filtered by Row Level Security.

## AI assistance

- The provider key is read by the server only and sent to Google in a header; it is never returned, logged or stored.
- Off until a workspace Owner or Admin accepts the disclosure; `ai_settings` and `ai_requests` cannot be written through the API.
- Context is read with the asking person's session, so the policies above bound it. The usage record holds no prompt or answer.
- The model has no tools. Answers are validated against a fixed shape and nothing is saved until the person applies it with their own permissions.
- Redaction of keys, passwords and addresses in free text is best-effort and is not a guarantee.

## Client collaboration

- `shared_task` builds the client's view of a task field by field; internal tables stay closed to clients.
- Task comments reach a client only when flagged, and only managers may flag them.
- Request history, work reviews and test results are written by functions and triggers, not by direct inserts.
