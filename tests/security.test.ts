import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import type { PGlite } from "@electric-sql/pglite";
import { as, createDb, createUser } from "./helpers/db";

let db: PGlite;
const u: Record<string, string> = {};
let ws: string, otherWs: string, project: string, secondProject: string;

const one = async (uid: string | null, sql: string, params: unknown[] = []) => (await as(db, uid, sql, params))[0];
const count = async (uid: string | null, table: string, where = "true", params: unknown[] = []) =>
  Number((await one(uid, `select count(*) n from ${table} where ${where}`, params)).n);
const denied = (p: Promise<unknown>, pattern?: RegExp) =>
  assert.rejects(p, pattern ?? /permission|row-level security|Only|cannot|archived|managed|access/i);

async function invite(admin: string, workspace: string, email: string, role: string, projects: string[] = []) {
  return (await one(admin, "select create_invitation($1, $2, $3, $4) r", [workspace, email, role, projects])).r.token as string;
}
async function join(key: string, workspace: string, admin: string, role: string, projects: string[] = []) {
  const token = await invite(admin, workspace, `${key}@test.dev`, role, projects);
  await as(db, u[key], "select accept_invitation($1)", [token]);
}
const newTask = async (uid: string, extra: { assignee?: string; title?: string; sprint?: string } = {}) =>
  one(uid, "insert into tasks (project_id, title, assignee_id, sprint_id) values ($1, $2, $3, $4) returning *",
    [project, extra.title ?? "A task", extra.assignee ?? null, extra.sprint ?? null]);
const move = (uid: string, bug: string, to: string, comment = "", assignee: string | null = null, dup: string | null = null, share = false) =>
  as(db, uid, "select transition_bug($1,$2,$3,$4,$5,$6)", [bug, to, comment, assignee, dup, share]);

before(async () => {
  db = await createDb();
  for (const k of ["owner", "pm", "dev", "dev2", "qa", "client", "outsider", "late"]) u[k] = await createUser(db, `${k}@test.dev`);
  ws = (await one(u.owner, "select create_workspace('Alpha') id")).id;
  otherWs = (await one(u.outsider, "select create_workspace('Beta') id")).id;
  project = (await one(u.owner, `select create_project($1, '{"name":"Web App","key":"web"}') id`, [ws])).id;
  secondProject = (await one(u.owner, `select create_project($1, '{"name":"Secret","key":"SEC"}') id`, [ws])).id;
  await join("pm", ws, u.owner, "project_manager", [project]);
  await join("dev", ws, u.owner, "developer", [project]);
  await join("dev2", ws, u.owner, "developer", [project]);
  await join("qa", ws, u.owner, "qa", [project]);
  await join("client", ws, u.owner, "client", [project]);
});

describe("workspace isolation", () => {
  test("anonymous callers get nothing", async () => {
    await denied(as(db, null, "select * from workspaces"));
    await denied(as(db, null, "select create_workspace('x x')"));
  });
  test("outsiders cannot read another workspace", async () => {
    for (const t of ["workspaces", "projects", "workspace_members", "activity_logs"]) {
      const col = t === "workspaces" ? "id" : "workspace_id";
      assert.equal(await count(u.outsider, t, `${col} = $1`, [ws]), 0, t);
    }
    assert.equal(await count(u.outsider, "profiles", "id = $1", [u.dev]), 0);
  });
  test("outsiders cannot write into another workspace", async () => {
    await denied(newTask(u.outsider));
    await denied(as(db, u.outsider, "insert into bugs (project_id, title) values ($1, 'intrusion')", [project]));
    assert.equal((await as(db, u.outsider, "update projects set name = 'pwned' where id = $1 returning id", [project])).length, 0);
    await denied(as(db, u.outsider, "select create_invitation($1, 'x@y.dev', 'admin')", [ws]));
    await denied(as(db, u.outsider, "insert into project_members (project_id, workspace_id, user_id) values ($1, $2, $3)", [project, ws, u.outsider]));
  });
  test("a task cannot be re-pointed at another workspace", async () => {
    const t = await newTask(u.owner);
    await denied(as(db, u.owner, "update tasks set workspace_id = $1 where id = $2", [otherWs, t.id]), /identity cannot change/);
  });
  test("internal helper functions are not callable", async () => {
    await denied(as(db, u.dev, "select app.notify($1, $2, 'x', 'spam', '', '')", [u.owner, ws]));
    await denied(as(db, u.dev, "select app.release_work($1, $2, null)", [u.owner, ws]));
  });
});

describe("membership and invitations", () => {
  test("one user holds different roles in different workspaces", async () => {
    const token = await invite(u.outsider, otherWs, "dev@test.dev", "project_manager");
    await as(db, u.dev, "select accept_invitation($1)", [token]);
    const rows = await as(db, u.dev, "select role from workspace_members where user_id = $1 order by role", [u.dev]);
    assert.deepEqual(rows.map((r) => r.role), ["developer", "project_manager"]);
  });
  test("invitation is bound to the invited email and single use", async () => {
    const token = await invite(u.owner, ws, "late@test.dev", "developer");
    await denied(as(db, u.outsider, "select accept_invitation($1)", [token]), /different email/);
    const info = (await one(null, "select get_invitation($1) i", [token])).i;
    assert.equal(info.state, "open");
    await as(db, u.late, "select accept_invitation($1)", [token]);
    await denied(as(db, u.late, "select accept_invitation($1)", [token]), /already been used/);
  });
  test("only admins manage roles; the owner is protected", async () => {
    assert.equal((await as(db, u.pm, "update workspace_members set role='admin' where workspace_id=$1 and user_id=$2 returning role", [ws, u.pm])).length, 0);
    await denied(as(db, u.owner, "update workspace_members set role='developer' where workspace_id=$1 and user_id=$2", [ws, u.owner]), /owner must remain/);
    await denied(as(db, u.owner, "select remove_member($1,$2)", [ws, u.owner]), /owner cannot be removed/);
  });
  test("removing a member revokes access and unassigns open work", async () => {
    const t = await newTask(u.owner, { assignee: u.late, title: "late work" }).catch(() => null);
    assert.equal(t, null, "cannot assign someone who is not on the project");
    await as(db, u.owner, "insert into project_members (project_id, workspace_id, user_id) values ($1,$2,$3)", [project, ws, u.late]);
    const task = await newTask(u.owner, { assignee: u.late });
    await as(db, u.owner, "select remove_member($1,$2)", [ws, u.late]);
    assert.equal((await one(u.owner, "select assignee_id from tasks where id=$1", [task.id])).assignee_id, null);
    assert.equal(await count(u.late, "tasks"), 0);
  });
});

describe("project access and task permissions", () => {
  test("members only see projects they belong to; admins see all", async () => {
    assert.equal(await count(u.dev, "projects", "workspace_id=$1", [ws]), 1);
    assert.equal(await count(u.owner, "projects", "workspace_id=$1", [ws]), 2);
    await denied(as(db, u.dev, "insert into tasks (project_id, title) values ($1, 'sneaky')", [secondProject]));
  });
  test("task ids are sequential per project", async () => {
    const a = await newTask(u.pm), b = await newTask(u.pm);
    assert.equal(b.number, a.number + 1);
    assert.match(b.key, /^WEB-\d+$/);
    assert.equal(b.reporter_id, u.pm);
  });
  test("developers update progress on their own tasks only", async () => {
    const mine = await newTask(u.pm, { assignee: u.dev });
    await as(db, u.dev, "update tasks set status='in_progress', actual_hours=2 where id=$1", [mine.id]);
    await denied(as(db, u.dev, "update tasks set title='renamed' where id=$1", [mine.id]), /permission to change: title/);
    await denied(as(db, u.dev2, "update tasks set status='done' where id=$1", [mine.id]), /permission to change: status/);
    await denied(as(db, u.dev, "update tasks set assignee_id=$2 where id=$1", [mine.id, u.dev2]), /assignee_id/);
    await denied(as(db, u.dev, "insert into tasks (project_id, title, assignee_id) values ($1,'x task',$2)", [project, u.dev2]), /Only project managers can assign/);
    assert.equal((await as(db, u.dev, "delete from tasks where id=$1 returning id", [mine.id])).length, 0);
    await as(db, u.dev, "update tasks set status='in_review' where id=$1", [mine.id]);
    await as(db, u.qa, "update tasks set status='done' where id=$1", [mine.id]);
    const done = await one(u.dev, "select completed_at from tasks where id=$1", [mine.id]);
    assert.ok(done.completed_at);
    assert.ok(await count(u.dev, "task_status_history", "task_id=$1", [mine.id]) >= 4);
  });
  test("workspace toggle can stop developers creating tasks", async () => {
    await as(db, u.owner, `update workspaces set settings='{"permissions":{"developers_can_create_tasks":false}}' where id=$1`, [ws]);
    await denied(newTask(u.dev));
    await as(db, u.owner, "update workspaces set settings='{}' where id=$1", [ws]);
    await newTask(u.dev);
  });
});

describe("sprints", () => {
  test("only one active sprint per project, and completion carries work forward", async () => {
    const sprint = (name: string) => one(u.pm,
      "insert into sprints (project_id, name, start_date, end_date) values ($1,$2,current_date,current_date+14) returning id", [project, name]);
    const s1 = (await sprint("S one")).id, s2 = (await sprint("S two")).id;
    await as(db, u.pm, "update sprints set status='active' where id=$1", [s1]);
    await denied(as(db, u.pm, "update sprints set status='active' where id=$1", [s2]), /already has an active sprint/);
    await denied(as(db, u.pm, "update sprints set status='completed' where id=$1", [s1]), /Complete sprint/);
    await denied(as(db, u.dev, "select complete_sprint($1)", [s1]), /Only project managers/);
    const done = await newTask(u.pm, { sprint: s1 });
    const open = await newTask(u.pm, { sprint: s1 });
    assert.equal(done.status, "todo", "backlog tasks added to a sprint become To Do");
    await as(db, u.pm, "update tasks set status='done', estimate_hours=3 where id=$1", [done.id]);
    const report = (await one(u.pm, "select complete_sprint($1,$2) r", [s1, s2])).r;
    assert.equal(report.committed_tasks, 2);
    assert.equal(report.completed_tasks, 1);
    assert.equal(report.carried_tasks, 1);
    assert.equal((await one(u.pm, "select sprint_id from tasks where id=$1", [open.id])).sprint_id, s2);
    await denied(as(db, u.pm, "update sprints set status='active' where id=$1", [s1]), /cannot be reopened/);
    await denied(as(db, u.pm, "delete from sprints where id=$1", [s1]), /history/);
    await as(db, u.pm, "update sprints set status='active' where id=$1", [s2]);
    await as(db, u.pm, "select complete_sprint($1, null)", [s2]);
    assert.equal((await one(u.pm, "select status, sprint_id from tasks where id=$1", [open.id])).status, "backlog");
  });
});

describe("client confidentiality", () => {
  test("clients see no internal tables", async () => {
    await newTask(u.pm);
    for (const t of ["tasks", "task_comments", "task_attachments", "sprints", "activity_logs", "task_status_history", "workspace_invitations"]) {
      assert.equal(await count(u.client, t), 0, t);
    }
    await denied(newTask(u.client));
  });
  test("clients see only client-visible tasks, through the safe function", async () => {
    const shared = await newTask(u.pm, { title: "Shared milestone" });
    await as(db, u.pm, "update tasks set client_visible=true where id=$1", [shared.id]);
    const rows = await as(db, u.client, "select * from client_tasks($1)", [project]);
    assert.deepEqual(rows.map((r) => r.title), ["Shared milestone"]);
    assert.ok(!("actual_hours" in rows[0]));
    assert.equal((await as(db, u.client, "select * from client_tasks($1)", [secondProject])).length, 0);
    assert.equal((await as(db, u.client, "select * from project_progress($1)", [ws])).length, 1);
  });
  test("client bug reports are sanitised and internal notes stay hidden", async () => {
    const bug = await one(u.client,
      "insert into bugs (project_id, title, assignee_id, priority, status) values ($1,'Client bug',$2,'high','closed') returning *", [project, u.dev]);
    assert.equal(bug.status, "reported");
    assert.equal(bug.assignee_id, null);
    assert.equal(bug.priority, "medium");
    assert.equal(bug.client_visible, true);
    const internal = await one(u.pm, "insert into bugs (project_id, title) values ($1,'Internal bug') returning id", [project]);
    assert.equal(await count(u.client, "bugs", "id=$1", [internal.id]), 0);
    await as(db, u.dev, "insert into bug_comments (bug_id, body) values ($1,'secret developer note')", [bug.id]);
    await as(db, u.client, "insert into bug_comments (bug_id, body, is_internal) values ($1,'client reply', true)", [bug.id]);
    const seen = await as(db, u.client, "select body, is_internal from bug_comments where bug_id=$1", [bug.id]);
    assert.deepEqual(seen, [{ body: "client reply", is_internal: false }]);
    assert.equal(await count(u.client, "notifications", "body like '%secret%'"), 0);
    await denied(move(u.client, bug.id, "closed"), /cannot move|Only/);
    assert.equal((await as(db, u.client, "update bugs set severity='critical' where id=$1 returning id", [bug.id])).length, 0);
  });
});

describe("bug lifecycle", () => {
  test("full path with role checks and mandatory comments", async () => {
    const bug = (await one(u.qa, "insert into bugs (project_id, title, client_visible) values ($1,'Broken login', true) returning id", [project])).id;
    await denied(move(u.dev, bug, "triaged"), /Only QA or a project manager/);
    await move(u.qa, bug, "triaged");
    await denied(move(u.pm, bug, "assigned"), /Choose an assignee/);
    await move(u.pm, bug, "assigned", "", u.dev);
    await denied(move(u.dev2, bug, "in_progress"), /Only the assigned developer/);
    await move(u.dev, bug, "in_progress");
    await denied(move(u.dev, bug, "closed"), /cannot move/);
    await denied(move(u.dev, bug, "fixed"), /comment is required/);
    await move(u.dev, bug, "fixed", "Fixed the token refresh");
    await move(u.dev, bug, "ready_for_qa");
    await denied(move(u.dev, bug, "verified"), /Only QA/);
    await denied(move(u.qa, bug, "reopened"), /comment is required/);
    await move(u.qa, bug, "reopened", "Still failing on Safari");
    await move(u.dev, bug, "in_progress");
    await move(u.dev, bug, "fixed", "Handled Safari", null, null, true);
    await move(u.dev, bug, "ready_for_qa");
    await move(u.qa, bug, "verified");
    await move(u.qa, bug, "closed");
    const row = await one(u.qa, "select status, reopen_count, resolved_at, closed_at from bugs where id=$1", [bug]);
    assert.equal(row.status, "closed");
    assert.equal(row.reopen_count, 1);
    assert.ok(row.resolved_at && row.closed_at);
    assert.equal(await count(u.qa, "bug_status_history", "bug_id=$1", [bug]), 12);
    assert.deepEqual((await as(db, u.client, "select body from bug_comments where bug_id=$1", [bug])).map((r) => r.body), ["Handled Safari"]);
  });
  test("status cannot be changed outside the workflow", async () => {
    const bug = (await one(u.pm, "insert into bugs (project_id, title) values ($1,'Shortcut') returning id", [project])).id;
    await denied(as(db, u.owner, "update bugs set status='closed' where id=$1", [bug]), /bug workflow/);
    await as(db, u.pm, "update bugs set assignee_id=$2 where id=$1", [bug, u.dev]);
    assert.equal((await one(u.pm, "select status from bugs where id=$1", [bug])).status, "assigned");
  });
});

describe("meetings and action items", () => {
  test("visibility, sharing and assignee updates", async () => {
    const data = { project_id: project, title: "Kickoff", meeting_type: "client_discussion", starts_at: "2030-01-01T10:00:00Z", ends_at: "2030-01-01T11:00:00Z" };
    await denied(as(db, u.dev, "select save_meeting(null,$1,$2,$3)", [ws, JSON.stringify(data), []]), /Only admins and project managers/);
    const m = (await one(u.pm, "select save_meeting(null,$1,$2,$3) id", [ws, JSON.stringify(data), [u.dev, u.client]])).id;
    const hidden = (await one(u.pm, "select save_meeting(null,$1,$2,$3) id", [ws, JSON.stringify({ ...data, title: "Internal" }), [u.dev]])).id;
    assert.equal(await count(u.client, "meetings", "id=$1", [m]), 1);
    assert.equal(await count(u.client, "meetings", "id=$1", [hidden]), 0);
    await as(db, u.dev, "insert into meeting_notes (meeting_id, body) values ($1,'internal minutes')", [m]);
    await as(db, u.pm, "insert into meeting_notes (meeting_id, body, shared_with_client) values ($1,'shared minutes', true)", [m]);
    assert.deepEqual((await as(db, u.client, "select body from meeting_notes")).map((r) => r.body), ["shared minutes"]);
    await denied(as(db, u.client, "insert into meeting_notes (meeting_id, body) values ($1,'x')", [m]));
    const item = (await one(u.pm, "insert into action_items (meeting_id, title, assignee_id, due_date) values ($1,'Send specs',$2, current_date - 1) returning id", [m, u.client])).id;
    await as(db, u.client, "select sync_reminders($1)", [ws]);
    await as(db, u.client, "select sync_reminders($1)", [ws]);
    assert.equal(await count(u.client, "notifications", "type='action_item_overdue'"), 1);
    await denied(as(db, u.client, "update action_items set title='changed' where id=$1", [item]), /only update the status/);
    await as(db, u.client, "update action_items set status='done' where id=$1", [item]);
    await as(db, u.client, "update meeting_participants set response='accepted' where meeting_id=$1 and user_id=$2", [m, u.client]);
  });
});

describe("meeting record ownership", () => {
  test("participants change only their own minutes and action items", async () => {
    const data = { project_id: project, title: "Ownership", starts_at: "2030-02-01T10:00:00Z", ends_at: "2030-02-01T11:00:00Z" };
    const m = (await one(u.pm, "select save_meeting(null,$1,$2,$3) id", [ws, JSON.stringify(data), [u.dev, u.dev2]])).id;
    const pmNote = (await one(u.pm, "insert into meeting_notes (meeting_id, body) values ($1,'pm minutes') returning id", [m])).id;
    const devNote = (await one(u.dev, "insert into meeting_notes (meeting_id, body) values ($1,'dev minutes') returning id", [m])).id;
    const changed = async (uid: string, sql: string, id: string) => (await as(db, uid, `${sql} where id=$1 returning id`, [id])).length;
    assert.equal(await changed(u.dev, "update meeting_notes set body='rewritten'", pmNote), 0);
    assert.equal(await changed(u.dev, "delete from meeting_notes", pmNote), 0);
    assert.equal(await changed(u.dev2, "delete from meeting_notes", devNote), 0);
    assert.equal(await changed(u.dev, "update meeting_notes set body='corrected'", devNote), 1);
    await denied(as(db, u.dev, "update meeting_notes set author_id=$2 where id=$1", [devNote, u.pm]), /author of a note/);
    assert.equal(await changed(u.pm, "update meeting_notes set body='tidied'", devNote), 1);

    const item = (await one(u.pm, "insert into action_items (meeting_id, title, assignee_id) values ($1,'Assigned to dev',$2) returning id", [m, u.dev])).id;
    await denied(as(db, u.dev, "update action_items set title='softened' where id=$1", [item]), /only update the status/);
    assert.equal(await changed(u.dev, "delete from action_items", item), 0);
    assert.equal(await changed(u.dev2, "update action_items set status='done'", item), 0);
    assert.equal(await changed(u.dev, "update action_items set status='done'", item), 1);
    const own = (await one(u.dev2, "insert into action_items (meeting_id, title) values ($1,'My follow-up') returning id", [m])).id;
    assert.equal(await changed(u.dev2, "update action_items set title='My follow-up, renamed'", own), 1);
    assert.equal(await changed(u.dev2, "delete from action_items", own), 1);
    assert.equal(await changed(u.pm, "delete from action_items", item), 1);
  });
});

describe("notifications", () => {
  test("assignment notifies only the assignee, and preferences are honoured", async () => {
    const before = await count(u.dev2, "notifications", "type='task_assigned'");
    await newTask(u.pm, { assignee: u.dev2 });
    assert.equal(await count(u.dev2, "notifications", "type='task_assigned'"), before + 1);
    assert.equal(await count(u.dev, "notifications", "user_id=$1", [u.dev2]), 0);
    await as(db, u.dev2, "insert into notification_preferences (user_id, type, in_app) values ($1,'task_assigned', false)", [u.dev2]);
    await newTask(u.pm, { assignee: u.dev2 });
    assert.equal(await count(u.dev2, "notifications", "type='task_assigned'"), before + 1);
    await denied(as(db, u.dev, "insert into notifications (user_id, workspace_id, type, title) values ($1,$2,'x','fake')", [u.owner, ws]));
  });
});

describe("attachments", () => {
  test("storage follows task and bug permissions", async () => {
    const t = await newTask(u.pm);
    const path = `${ws}/${project}/tasks/${t.id}/abc_spec.pdf`;
    const put = (uid: string, p: string) => as(db, uid, "insert into storage.objects (bucket_id, name, owner_id) values ('attachments',$1,$2)", [p, uid]);
    await denied(put(u.outsider, path));
    await denied(put(u.client, path));
    await put(u.dev, path);
    await as(db, u.dev, "insert into task_attachments (task_id, file_name, storage_path, size_bytes) values ($1,'spec.pdf',$2,10)", [t.id, path]);
    assert.equal(await count(u.qa, "storage.objects", "name=$1", [path]), 1);
    assert.equal(await count(u.client, "storage.objects", "name=$1", [path]), 0);
    assert.equal(await count(u.outsider, "storage.objects", "name=$1", [path]), 0);

    const bug = (await one(u.client, "insert into bugs (project_id, title) values ($1,'With screenshot') returning id", [project])).id;
    const secret = `${ws}/${project}/bugs/${bug}/x_internal.log`;
    await put(u.dev, secret);
    await as(db, u.dev, "insert into bug_attachments (bug_id, file_name, storage_path, size_bytes, is_internal) values ($1,'internal.log',$2,5,true)", [bug, secret]);
    assert.equal(await count(u.client, "storage.objects", "name=$1", [secret]), 0);
    await put(u.client, `${ws}/${project}/bugs/${bug}/y_shot.png`);
    await denied(as(db, u.dev, "insert into bug_attachments (bug_id, file_name, storage_path, size_bytes) values ($1,'f','somewhere/else',1)", [bug]), /check constraint/);
  });
});

describe("archive and delete", () => {
  test("archived workspaces are read-only and deletion cascades cleanly", async () => {
    await as(db, u.owner, "update workspaces set archived_at=now() where id=$1", [ws]);
    await denied(newTask(u.pm), /archived/);
    await denied(as(db, u.owner, "select create_invitation($1,'z@test.dev','qa')", [ws]), /archived/);
    assert.ok(await count(u.pm, "tasks") > 0);
    assert.equal((await as(db, u.pm, "delete from workspaces where id=$1 returning id", [ws])).length, 0);
    await as(db, u.owner, "delete from workspaces where id=$1", [ws]);
    assert.equal(Number((await db.query<{ n: string }>("select count(*) n from tasks")).rows[0].n), 0);
  });
  test("deletes that return rows work, as the app issues them", async () => {
    const w = (await one(u.outsider, "select create_workspace('Gamma') id")).id;
    const p = (await one(u.outsider, `select create_project($1, '{"name":"Del","key":"DEL"}') id`, [w])).id;
    const t = (await one(u.outsider, "insert into tasks (project_id,title) values ($1,'tt') returning id", [p])).id;
    const c = (await one(u.outsider, "insert into task_comments (task_id,body) values ($1,'hi') returning id", [t])).id;
    const m = (await one(u.outsider, "select save_meeting(null,$1,$2,'{}') id", [w, JSON.stringify({ project_id: p, title: "Sync", starts_at: "2030-01-01T10:00:00Z", ends_at: "2030-01-01T11:00:00Z" })])).id;
    for (const [table, id] of [["task_comments", c], ["tasks", t], ["meetings", m], ["projects", p]]) {
      assert.equal((await as(db, u.outsider, `delete from ${table} where id=$1 returning id`, [id])).length, 1, table);
    }
    await as(db, u.outsider, "update workspaces set archived_at=now() where id=$1", [w]);
    assert.equal((await as(db, u.outsider, "delete from workspaces where id=$1 returning id", [w])).length, 1);
  });
  test("deleting a project removes its work", async () => {
    const p = (await one(u.outsider, `select create_project($1, '{"name":"Temp","key":"TMP"}') id`, [otherWs])).id;
    const s = (await one(u.outsider, "insert into sprints (project_id,name,start_date,end_date) values ($1,'S1',current_date,current_date) returning id", [p])).id;
    const t = (await one(u.outsider, "insert into tasks (project_id,title,sprint_id,assignee_id) values ($1,'tt',$2,$3) returning id", [p, s, u.outsider])).id;
    await as(db, u.outsider, "insert into bugs (project_id,title,related_task_id) values ($1,'bb',$2)", [p, t]);
    await as(db, u.outsider, "delete from projects where id=$1", [p]);
    assert.equal(await count(u.outsider, "tasks", "project_id=$1", [p]), 0);
  });
});
