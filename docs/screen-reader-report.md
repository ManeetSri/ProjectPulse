# Screen reader QA

**Manual verification: BLOCKED.** No VoiceOver or NVDA session has taken place. This document holds the code-level fixes made on 3 December 2026 and the checklist for a person to run. Keyboard, structure and DOM checks are not screen reader verification.

| Field | Value |
|---|---|
| Intended environment | macOS (Darwin 27.2) with Safari or Chrome and VoiceOver; or Windows with Firefox or Chrome and NVDA |
| Screen reader and version | not recorded: no session |
| Date of manual test | none |
| Workflows completed manually | none |

## Issues found by reading the code, and fixed

| Issue | Fix | Checked |
|---|---|---|
| Status messages sat in a region that was hidden until a message arrived, and everything outside an open dialog is hidden from assistive technology | Permanent live regions at the page root and inside every dialog; errors use `alert` | DOM in browser: both regions inside the dialog; "Invitation revoked" written to the region |
| Checkbox groups (project access, members) had a `<label>` that named nothing | `role="group"` named by the field title | DOM in browser |
| Loading placeholders were empty live regions | Hidden "Loading…" text | Code |
| After sign-up or a reset request, the form vanished and focus was lost | Focus moves to the result, with a heading after sign-up | Code |
| Error notices were announced politely | Danger notices use `alert` | Code |
| Search result count was silent | Hidden status with the count | Code |
| Invitation pages for used or revoked links had no heading | Added a hidden heading | Code |
| A failed invitation email explained itself only in a tooltip | The reason is also in the text | Code |

## Manual checklist

VoiceOver: <kbd>Cmd</kbd>+<kbd>F5</kbd> to start. <kbd>VO</kbd> is <kbd>Control</kbd>+<kbd>Option</kbd>. <kbd>VO</kbd>+<kbd>U</kbd> opens the rotor (headings, landmarks, links, form controls). NVDA: <kbd>H</kbd> headings, <kbd>D</kbd> landmarks, <kbd>F</kbd> fields, <kbd>NVDA</kbd>+<kbd>F7</kbd> element list.

For each row note: Pass or Fail, what was heard, and what was expected.

| # | Workflow | Listen for | Result |
|---|---|---|---|
| 1 | Sign in and sign up | One h1; each field's label, "required" and error; wrong password announced; after sign-up the result is read | |
| 2 | Dashboard | Greeting heading; figures read with their labels; widget headings in the rotor; chart data available as a table | |
| 3 | Sidebar and workspace switcher | "Main" navigation landmark; current page announced; switcher states the current workspace; skip link moves to content | |
| 4 | Projects list and detail | Table named, column headers read per cell; sort state; tab links and current tab | |
| 5 | Task list and board | Row actions named after the task; the card menu changes status without dragging, and the change is announced | |
| 6 | Forms and validation | Submitting empty moves to the first invalid field and reads its error; help text read | |
| 7 | Dialogs, drawers, menus | Dialog title on open; focus stays inside; <kbd>Esc</kbd> closes; focus returns; unsaved-changes warning is heard | |
| 8 | Invite a member | Role and project group names; the link dialog's email status is read | |
| 9 | Change a role | Gained and lost permissions are read before confirming | |
| 10 | Notifications | Bell announces unread count; list items distinguish unread; "mark all read" announced | |
| 11 | Settings | Section navigation; each checkbox in the preferences table names event and channel; push card state | |
| 12 | Password reset and email change | Result messages announced; pending email notice read | |
| 13 | Command menu (<kbd>Cmd</kbd>+<kbd>K</kbd>) | Result count; each option as arrows move | |

## Remaining failures

Unknown until the session is run.
