# Kanban-first transformation: report

10 December 2026. Committed on `projectpulse-initial-build`, not pushed or deployed. No database, row-security, sign-in, role or integration change.

## 1 and 2. Screens audited, and what each is now

| Screen | Was | Now |
|---|---|---|
| Work → Tasks | Table, board as an option | **Board by status** (default); board by person; table in the View menu |
| Project → Tasks | Table, and a separate Board page | **The same board**; the Board page is merged into it |
| Project → Planning | Table with "plan into" boxes | **Board:** Not planned yet, then each open sprint |
| Sprints page, one project selected | Two-column planner | **The same planning board** |
| Work → Sprints; Project → Sprints | Table | **Board:** Planned, Active, Completed |
| One sprint | Board or list | **Board** (default); table in the View menu |
| Work → Bugs / Problems | Table, board as an option | **Board** (default); table in the View menu; Statistics unchanged |
| Project → Bugs / Problems | List | **Board** for that project |
| Requests (feature and other client requests) | Table | **Board:** Pending, Under review, Approved, Rejected, Completed |
| Meetings → Requests | Table | **Board:** Pending, Another time proposed, Scheduled, Declined, Withdrawn |
| Project → Test cases | List | **Board:** Failed, Blocked, Not run, Passed |
| Project → Requirements | List | **Board:** Draft, Proposed, Approved, Done, Rejected |
| Project → Milestones | Expanding list | **Board:** Open, Completed, Archived; a card opens its tasks |
| Projects | Table or grid, with tabs | **Board by status**; table in the View menu |
| Project → Shared work (client) | Table | **Board** by stage, read-only |
| Home: "Your tasks" | Table | **Board** |
| Home: other task tables | Tables | Cards |
| Home and client project overview: shared work | Table | Count by stage, linking to the board |
| Meetings → Upcoming, Today, Past and so on | Table | **Schedule grouped by day** |

## 3. Kept as they were, and why

| Screen | Why |
|---|---|
| Meeting calendar | Time, not stages |
| Notifications, activity, security history | Chronological feeds |
| People, project team, invitations, removed members, workspaces | Directories and records |
| Roles and permissions, settings, profile, workflow, import preview | Structured forms and a permission matrix |
| Reports, chart data, Home's "More detail" project table, AI usage | Analytical tables |
| Trash, data export, files, documents | Records with no stages |
| Follow-ups | A two-state checklist; a board would add nothing |
| Home's short lists (new bugs, requests, test cases to run) and project overview | A few actionable items, not a whole workflow |

## 4. Reusable pieces

- `src/components/kanban.tsx` — columns, cards, drag and drop, "Move to" menu, column jump on phones, empty states, 20 cards per column with "Show more", spoken announcements.
- `src/lib/boards.ts` — which moves each viewer is offered, in one tested place.
- `src/components/view-menu.tsx` — the Board/Table choice.
- Existing filters, task and bug menus, forms and dialogs are reused.

## 5. Workflows and permissions preserved

- Every move uses the same call the old screen or panel used (`transition_bug`, `review_client_request`, `answer_meeting_request`, `record_test_run`, sprint start, pause and completion, row updates). The database decides, as before.
- Moves that need information still ask for it: bug notes and assignee, request replies, test run notes, sprint carry-over, meeting time or reason.
- Clients cannot move requests, bugs, tasks or shared work, and see no assignee or reporter names on bug cards.
- "Make a task" and "Report bug" from a failed test are unchanged.
- A move shows at once and goes back, with a message, if the server refuses it (checked by forcing a refusal).

Removed because the board covers them: the project grid view, the "Current / Completed" project tabs, the status filters on milestone, requirement and test boards, and column sorting in the meetings table.

## 6. Limits of the data

- Tasks have no "blocked" state, so the person view cannot show it.
- Milestones have no owner field, so no owner is shown.
- Cards show no attachment or comment counts; that needs extra queries.
- Bug columns are the app's real statuses (Reported, Reviewed, Assigned, In Progress, Fixed, Ready for QA, Verified, Closed, Reopened, plus Rejected and Duplicate when used).
- Sprints have no approval step. Sprint approval happens on the client's sprint request.
- "Feature requests" are one category of client request, so they share a board with a category filter.
- Cards cannot be reordered within a column.

## 7. Performance

- Boards draw 20 cards per column; **the records behind them are still all loaded**, by the same queries as before.
- No per-card requests.
- A card that changes column while you watch stays in view, even in a long column.
- Compressed page code: Tasks 322 KB (was 321), Home 327 (325), Projects 318 (325), Meetings 385 (368, because its requests are now a board).

## 8. Accessibility

- Automated scan (WCAG 2.2 AA rules): no violations on the board screens at desktop light and dark and at phone width, across the roles, in a local copy with made-up data.
- Dragging is by mouse or touch. Keyboard and screen-reader users move cards from each card's menu.
- Boards scroll from the keyboard; reduced-motion settings are respected.
- Not tested with a screen reader or on a real phone.

## 9. Tests

- 468 automated tests pass, 11 of them new (`tests/boards.test.ts`): for each role, offered moves are accepted by the database; clients and non-assignees are refused; another workspace can move nothing; a refused move reverts.
- Type check, lint and build pass.
- In the browser: drag and drop between columns, and moves through the menu on the task, person, planning, sprint, bug, request, meeting-request, test, requirement, milestone and project boards.
- No end-to-end test suite exists, and nothing was run against your live site.

A second reviewer then read the changes. It found no data loss or serious permission fault, and nine smaller ones, all fixed: moved cards could disappear behind "Show more"; a hidden status filter could stay applied on the board; the Home task cards showed six arbitrary tasks with no way to the rest; the person board left out owners and administrators; Home's board hid what you moved to Done; clients could see a team follow-up note; the planning board used a different permission from the database; its cards had lost most task actions; and a long press inside a dialog could drag the card behind it (fixed in code; not tried on a touch device).

## 10. Needs your approval or decision

- Pushing and deployment.
- Loading each column in pages from the server, once a workspace has thousands of records.
- A "blocked" task state or a milestone owner (both database changes).
