# Client collaboration

A client takes part in a project they are assigned to. Everything below is enforced by row level security and database functions; hidden buttons are only presentation. The full matrix, observed against the real migrations, is in [role-matrix.md](role-matrix.md).

## What a client can do

| Task | Where |
|---|---|
| See assigned projects, progress, shared milestones and work items | Project → Overview, Shared work |
| Read requirements and documents shared with them | Project → Requirements, Documents |
| Comment on a shared work item; accept finished work or ask for changes | Open the item under Shared work |
| Send feature, change, resource, sprint and general requests, with priority and files; follow status and history | Requests |
| Report bugs with evidence and their own urgency; answer follow-up questions | Bugs |
| Meetings and notifications | As before |
| AI help to word requests and bug reports and to explain progress | Where AI is switched on |

## What a client cannot do

Create or delete workspaces or projects, change settings, assign or remove people, change roles, open audit, trash or administration, create or change sprints, approve their own requests, see internal tasks, notes, comments, test cases or unshared records, or see another client's project.

## Sprint requests

`pending → under_review → approved | rejected → completed`

1. The client chooses **Sprint request**: name, objective, description, dates, suggested items, business reason, priority.
2. Project managers on the project (and Owners and Admins) are notified and review it. Rejecting needs a reason.
3. After approval someone who may plan sprints presses **Create sprint** on the request. This makes a *planned* sprint, links it, adds to the request's history and tells the client. Approving alone creates nothing, and no client can create or start a sprint.

## Bug reports

A client's report is an ordinary bug, visible to them, so there is no second bug list to convert into. The team works it as usual:

| Team action | The client sees |
|---|---|
| Mark triaged (accept) | Under review |
| Assign / start | Accepted / Being worked on |
| Fixed / ready for QA | Fix made / Being checked |
| Reject (reason required) | Not accepted |
| Mark duplicate of another report | Already reported |
| **Ask for information** | A notice that a reply is needed; their reply clears it and tells whoever asked |

The reporter's urgency is stored as `reporter_priority`. The priority the team works by remains a triage decision. Internal comments stay internal; a status comment reaches the client only when "Show this comment to clients" is ticked.

## Shared work

- A task appears to the client only when it is marked visible to the client.
- The client view carries title, type, status, priority, dates, sprint name, shared comments and reviews. It never carries the description, assignee, estimates or internal comments.
- To write to the client, a Project Manager or Admin ticks **Send to the client** on the task's comment box.
- Accepting or asking for changes records the client's opinion and notifies the reviewers. It does not move the task.

## Notifications

In-app and, for verified and deliverable addresses that have not opted out, Gmail SMTP email: new requests and sprint requests, decisions, sprint planned, client comments and reviews (`client_feedback`), questions on a bug (`bug_info_requested`).

## Database functions

| Function | Purpose |
|---|---|
| `submit_client_request(project, type, title, description, priority, details)` | New request; sprint details are validated |
| `review_client_request(request, status, note)` | Decision, with history |
| `create_sprint_from_request(request, name, goal, start, end)` | Planned sprint from an approved request, once |
| `shared_task(task)` | The client-safe view |
| `comment_shared_task(task, body)` | Message in the client discussion |
| `submit_work_review(task, verdict, comment)` | Accept or ask for changes on finished work |
| `request_bug_info(bug, question)` | Question to the reporter |

## Testing

`tests/lifecycle.test.ts` and `tests/roles.test.ts` attempt these directly against the database as separate identities, including other projects, other tenants and internal records.
