/**
 * Attempts every action as every role, directly against the database with the real policies,
 * the way a hand-written API request would. Each attempt is rolled back.
 * `ROLE_MATRIX=1 npm test` also rewrites docs/role-matrix.md from the observed results.
 */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { before, describe, test } from "node:test";
import { createFixture, type Fixture } from "./helpers/fixture";

let f: Fixture;
const ids: Record<string, string> = {};
before(async () => {
  f = await createFixture();
  ids.task = await f.task(f.u.owner);
  ids.bug = await f.bug(f.u.owner);
  ids.secretTask = await f.task(f.u.owner, f.secret);
});

const ROLES = ["owner", "admin", "pm", "dev", "qa", "client"] as const;
type Step = [by: string, sql: string, params?: unknown[]];
class Rollback extends Error { constructor(public ok: boolean) { super("rollback"); } }

/** True when the final step succeeds and touches at least one row. */
async function attempt(steps: (me: string) => Step[], me: string) {
  const all = steps(me);
  try {
    await f.db.transaction(async (tx) => {
      const saved: Record<string, string> = {};
      let ok = false;
      for (const [index, [by, sql, params = []]] of all.entries()) {
        await tx.exec("reset role");
        await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [by]);
        if (by) await tx.exec("set local role authenticated");
        const resolved = params.map((p) => (typeof p === "string" && p.startsWith("$saved.") ? saved[p.slice(7)] : p));
        try {
          const { rows } = await tx.query<Record<string, string>>(sql, resolved);
          if (rows[0]?.save_as) saved[rows[0].save_as] = rows[0].id;
          if (index === all.length - 1) ok = rows.length > 0;
        } catch (e) {
          if (index !== all.length - 1) throw new Error(`setup failed: ${(e as Error).message} in ${sql}`);
          ok = false;
        }
      }
      throw new Rollback(ok);
    });
  } catch (e) {
    if (e instanceof Rollback) return e.ok;
    throw e;
  }
  return false;
}

type Case = { area: string; action: string; allowed: string; steps: (me: string) => Step[] };
const O = () => f.u.owner;
const one = (area: string, action: string, allowed: string, sql: string, params: () => unknown[] = () => []): Case =>
  ({ area, action, allowed, steps: (me) => [[me, sql, params()]] });

const sprint = (status: string): Step => [O(), `insert into sprints (project_id, workspace_id, name, start_date, end_date, status) values ($1,$2,'Probe',current_date,current_date+7,'${status}') returning id, 's' save_as`, [f.web, f.ws]];
/** A bug assigned to the person under test and moved to the requested state by the owner. */
const bugAt = (me: string, ...moves: string[]): Step[] => [
  [O(), "insert into bugs (project_id, title) values ($1,'Probe') returning id, 'b' save_as", [f.web]],
  [O(), "select transition_bug($1,'assigned','',$2)", ["$saved.b", me]],
  ...moves.map((to): Step => [O(), "select transition_bug($1,$2,'note')", ["$saved.b", to]]),
];

/** A connected central account, for the scheduling cases. Set up by the database owner inside each attempt. */
const connected: Step = ["", "insert into google_connection (account_email, refresh_token) values ('central@gmail.com','sealed') on conflict do nothing", []];

const CASES = (): Case[] => [
  one("Workspace", "Open the workspace", "owner admin pm dev qa client", "select 1 where my_access($1) is not null", () => [f.ws]),
  one("Workspace", "Edit workspace details", "owner admin", "update workspaces set description='x' where id=$1 returning id", () => [f.ws]),
  one("Workspace", "Invite a member", "owner admin", "select create_invitation($1,'probe@test.dev','developer','{}')", () => [f.ws]),
  one("Workspace", "Read pending invitations", "owner admin", "select id from workspace_invitations where workspace_id=$1 limit 1", () => [f.ws]),
  { area: "Workspace", action: "Change another member's role", allowed: "owner admin", steps: (me) => [[me, "update workspace_members set role='qa' where workspace_id=$1 and user_id=$2 returning user_id", [f.ws, f.u.dev2]]] },
  { area: "Workspace", action: "Make themself an owner", allowed: "", steps: (me) => (me === O() ? [[me, "select 1 where false"]] : [[me, "update workspace_members set role='owner' where workspace_id=$1 and user_id=$2 returning user_id", [f.ws, me]]]) },
  one("Workspace", "Remove a member", "owner admin", "select remove_member($1,$2)", () => [f.ws, f.u.dev2]),
  one("Workspace", "Transfer ownership", "owner", "select transfer_ownership($1,$2,true)", () => [f.ws, f.u.dev2]),
  one("Workspace", "Change role permissions", "owner admin", "select set_role_permission($1,'developer','task.delete',false)", () => [f.ws]),
  one("Workspace", "Request a data export", "owner admin", "select create_export($1,'json','{}')", () => [f.ws]),
  one("Workspace", "Read the workspace audit log", "owner admin", "select id from audit_logs where workspace_id=$1 and project_id is null limit 1", () => [f.ws]),
  one("Projects", "Create a project", "owner admin", "select create_project($1,'{\"name\":\"Probe\",\"key\":\"PRB\"}')", () => [f.ws]),
  one("Projects", "Edit an assigned project", "owner admin pm", "update projects set description='x' where id=$1 returning id", () => [f.web]),
  { area: "Projects", action: "Add a developer to their project", allowed: "owner admin pm", steps: (me) => [[O(), "delete from project_members where project_id=$1 and user_id=$2 returning user_id", [f.web, f.u.dev2]], [me, "insert into project_members (project_id, workspace_id, user_id) values ($1,$2,$3) returning user_id", [f.web, f.ws, f.u.dev2]]] },
  one("Projects", "Add an admin to a project", "owner admin", "insert into project_members (project_id, workspace_id, user_id) values ($1,$2,$3) returning user_id", () => [f.web, f.ws, f.u.admin]),
  one("Projects", "Add a developer to a project they are not on", "owner admin", "insert into project_members (project_id, workspace_id, user_id) values ($1,$2,$3) returning user_id", () => [f.secret, f.ws, f.u.dev2]),
  one("Projects", "See information about a project they are not on", "owner admin pm", "select id from projects where id=$1", () => [f.secret]),
  one("Projects", "Read tasks of that project", "owner admin", "select id from tasks where project_id=$1", () => [f.secret]),
  one("Projects", "Create a task in that project", "owner admin", "insert into tasks (project_id, title) values ($1,'Probe') returning id", () => [f.secret]),
  one("Projects", "See who is on that project", "owner admin", "select user_id from project_members where project_id=$1", () => [f.secret]),
  one("Workspace", "Create another workspace", "owner admin", "select create_workspace('Probe Space')", () => []),
  { area: "Trash", action: "See the trash", allowed: "owner admin", steps: (me) => [[O(), "select soft_delete('task',$1,'probe')", [ids.task]], [me, "select id from list_trash($1) limit 1", [f.ws]]] },
  { area: "Trash", action: "Restore a deleted task", allowed: "owner admin", steps: (me) => [[O(), "select soft_delete('task',$1,'probe')", [ids.task]], [me, "select restore_record('task',$1)", [ids.task]]] },
  { area: "Trash", action: "Restore by writing the column", allowed: "", steps: (me) => [[O(), "select soft_delete('task',$1,'probe')", [ids.task]], [me, "update tasks set deleted_at=null where id=$1 returning id", [ids.task]]] },
  one("Client requests", "Submit a request about their project", "owner client", "select submit_client_request($1,'add_qa','Another tester','Please add one')", () => [f.web]),
  { area: "Client requests", action: "Approve a client request", allowed: "owner admin pm", steps: (me) => [[f.u.client, "select submit_client_request($1,'feature','New export','Please add it') id, 'r' save_as", [f.web]], [me, "select review_client_request($1,'approved','Agreed')", ["$saved.r"]]] },
  one("Tasks", "Read internal tasks", "owner admin pm dev qa", "select id from tasks where project_id=$1", () => [f.web]),
  one("Tasks", "Create a task", "owner admin pm dev qa", "insert into tasks (project_id, title) values ($1,'Probe') returning id", () => [f.web]),
  one("Tasks", "Edit someone else's task", "owner admin pm", "update tasks set title='Changed' where id=$1 returning id", () => [ids.task]),
  { area: "Tasks", action: "Assign a task to another person", allowed: "owner admin pm", steps: (me) => [[me, "update tasks set assignee_id=$2 where id=$1 returning id", [ids.task, me === f.u.dev ? f.u.qa : f.u.dev]]] },
  { area: "Tasks", action: "Move a task assigned to them", allowed: "owner admin pm dev qa", steps: (me) => [[O(), "update tasks set assignee_id=$2 where id=$1 returning id", [ids.task, me === f.u.client ? f.u.dev : me]], [me, "update tasks set status='in_progress' where id=$1 returning id", [ids.task]]] },
  one("Tasks", "Delete a task", "owner admin pm", "select soft_delete('task',$1,'probe')", () => [ids.task]),
  one("Tasks", "Comment on a task", "owner admin pm dev qa", "insert into task_comments (task_id, body) values ($1,'x') returning id", () => [ids.task]),
  one("Sprints", "Create a sprint", "owner admin pm", "insert into sprints (project_id, workspace_id, name, start_date, end_date) values ($1,$2,'Probe',current_date,current_date) returning id", () => [f.web, f.ws]),
  { area: "Sprints", action: "Complete a sprint", allowed: "owner admin pm", steps: (me) => [sprint("active"), [me, "select complete_sprint($1)", ["$saved.s"]]] },
  one("Sprints", "Create a milestone", "owner admin pm", "insert into milestones (project_id, name) values ($1,'Probe') returning id", () => [f.web]),
  one("Bugs", "Report a bug", "owner admin pm dev qa client", "insert into bugs (project_id, title) values ($1,'Probe') returning id", () => [f.web]),
  one("Bugs", "Read an internal bug", "owner admin pm dev qa", "select id from bugs where id=$1", () => [ids.bug]),
  one("Bugs", "Triage a reported bug", "owner admin pm qa", "select transition_bug($1,'triaged')", () => [ids.bug]),
  { area: "Bugs", action: "Start a bug assigned to them", allowed: "owner admin pm dev qa", steps: (me) => [...bugAt(me === f.u.client ? f.u.dev : me), [me, "select transition_bug($1,'in_progress')", ["$saved.b"]]] },
  { area: "Bugs", action: "Verify a fix", allowed: "owner admin pm qa", steps: (me) => [...bugAt(f.u.dev, "in_progress", "fixed", "ready_for_qa"), [me, "select transition_bug($1,'verified')", ["$saved.b"]]] },
  { area: "Bugs", action: "Skip the workflow by writing status", allowed: "", steps: (me) => [[me, "update bugs set status='closed' where id=$1 returning id", [ids.bug]]] },
  one("Meetings", "Record a meeting without a Google link", "owner admin pm", "select save_meeting(null,$1,$2,'{}')", () => [f.ws, JSON.stringify({ project_id: f.web, title: "Probe", starts_at: "2031-01-01T10:00:00Z", ends_at: "2031-01-01T11:00:00Z" })]),
  { area: "Meetings", action: "Schedule a Google Meet on their project", allowed: "owner admin pm client", steps: (me) => [connected, [me, "select schedule_meeting(null,'this',$1,$2,'{}')", [f.ws, JSON.stringify({ project_id: f.web, title: "Probe", date: "2031-01-01", start_time: "10:00", duration_minutes: 30, timezone: "UTC" })]]] },
  { area: "Meetings", action: "Schedule a Google Meet for the whole workspace", allowed: "owner admin pm", steps: (me) => [connected, [me, "select schedule_meeting(null,'this',$1,$2,'{}')", [f.ws, JSON.stringify({ title: "Probe", date: "2031-01-01", start_time: "10:00", duration_minutes: 30, timezone: "UTC" })]]] },
  { area: "Meetings", action: "Request a meeting", allowed: "owner dev qa", steps: (me) => [[me, "select request_meeting($1,$2,'{}')", [f.web, JSON.stringify({ title: "Probe", date: "2031-01-01", start_time: "10:00", duration_minutes: 30, timezone: "UTC" })]]] },
  { area: "Meetings", action: "Decline a meeting request", allowed: "owner admin pm", steps: (me) => [[f.u.dev, "select request_meeting($1,$2,'{}') id, 'q' save_as", [f.web, JSON.stringify({ title: "Probe", date: "2031-01-01", start_time: "10:00", duration_minutes: 30, timezone: "UTC" })]], [me, "select answer_meeting_request($1,'reject','no')", ["$saved.q"]]] },
  one("AI", "Use AI where it is switched on", "owner admin pm dev qa client", "select 1 where my_access($1)->'permissions' ? 'ai.use'", () => [f.ws]),
  one("AI", "Switch AI on or off and set limits", "owner admin", "select set_ai_settings($1,true,true)", () => [f.ws]),
  one("Requirements and QA", "Write a requirement", "owner admin pm", "insert into requirements (project_id, title) values ($1,'Probe') returning id", () => [f.web]),
  { area: "Requirements and QA", action: "Approve a requirement", allowed: "owner admin pm", steps: (me) => [[O(), "insert into requirements (project_id, title) values ($1,'Probe') returning id, 'r' save_as", [f.web]], [me, "update requirements set status='approved' where id=$1 returning id", ["$saved.r"]]] },
  { area: "Requirements and QA", action: "Read a requirement not shared with the client", allowed: "owner admin pm dev qa", steps: (me) => [[O(), "insert into requirements (project_id, title) values ($1,'Probe') returning id, 'r' save_as", [f.web]], [me, "select id from requirements where id=$1", ["$saved.r"]]] },
  one("Requirements and QA", "Write a test case", "owner admin pm qa", "insert into test_cases (project_id, title) values ($1,'Probe') returning id", () => [f.web]),
  { area: "Requirements and QA", action: "Record a test result", allowed: "owner admin pm qa", steps: (me) => [[O(), "insert into test_cases (project_id, title) values ($1,'Probe') returning id, 't' save_as", [f.web]], [me, "select record_test_run($1,'passed','')", ["$saved.t"]]] },
  one("Requirements and QA", "Write a project document", "owner admin pm qa", "insert into documents (project_id, title) values ($1,'Probe') returning id", () => [f.web]),
  one("Client collaboration", "Request a sprint", "owner client", "select submit_client_request($1,'sprint','Probe sprint','Please plan it','normal',$2)", () => [f.web, JSON.stringify({ sprint_name: "Probe", objective: "Probe", start_date: "2031-01-01", end_date: "2031-01-14" })]),
  { area: "Client collaboration", action: "Plan a sprint from an approved request", allowed: "owner admin pm", steps: (me) => [[f.u.client, "select submit_client_request($1,'sprint','Probe sprint','Please plan it','normal',$2) id, 'r' save_as", [f.web, JSON.stringify({ sprint_name: "Probe", objective: "Probe", start_date: "2031-01-01", end_date: "2031-01-14" })]], [O(), "select review_client_request($1,'approved','Agreed')", ["$saved.r"]], [me, "select create_sprint_from_request($1,'Probe','',current_date,current_date+13)", ["$saved.r"]]] },
  { area: "Client collaboration", action: "Write in a task's client discussion", allowed: "owner admin pm client", steps: (me) => [[O(), "update tasks set client_visible=true where id=$1 returning id", [ids.task]], [me, "select comment_shared_task($1,'Hello')", [ids.task]]] },
  { area: "Client collaboration", action: "Accept finished work", allowed: "owner client", steps: (me) => [[O(), "update tasks set client_visible=true, status='done' where id=$1 returning id", [ids.task]], [me, "select submit_work_review($1,'accepted','')", [ids.task]]] },
  { area: "Client collaboration", action: "Ask a reporter for more information", allowed: "owner admin pm qa", steps: (me) => [[f.u.client, "insert into bugs (project_id, title) values ($1,'Probe') returning id, 'b' save_as", [f.web]], [me, "select request_bug_info($1,'Which device?')", ["$saved.b"]]] },
];

describe("role capabilities, attempted directly against the database", () => {
  test("every role can do exactly what its permissions allow", async () => {
    const cases = CASES();
    const results: { area: string; action: string; seen: Record<string, boolean> }[] = [];
    const wrong: string[] = [];
    for (const c of cases) {
      const seen: Record<string, boolean> = {};
      for (const role of ROLES) {
        seen[role] = await attempt(c.steps, f.u[role]);
        const expected = c.allowed.split(" ").includes(role);
        if (seen[role] !== expected) wrong.push(`${role}: ${c.action} was ${seen[role] ? "allowed" : "refused"}`);
      }
      results.push({ area: c.area, action: c.action, seen });
    }
    if (process.env.ROLE_MATRIX) {
      writeFileSync("docs/role-matrix.md", [
        "# Role capability matrix", "",
        "Generated by `ROLE_MATRIX=1 npm test` from attempts made against the real migrations in an in-process Postgres.",
        "It shows default permissions; a workspace can narrow or widen them within each role's ceiling.", "",
        "| Area | Action | Owner | Admin | Project Manager | Developer | QA | Client |", "|---|---|---|---|---|---|---|---|",
        ...results.map((r) => `| ${r.area} | ${r.action} | ${ROLES.map((role) => (r.seen[role] ? "Yes" : "–")).join(" | ")} |`), "",
      ].join("\n"));
    }
    assert.deepEqual(wrong, []);
  });

  test("a changed role takes effect on the very next request", async () => {
    const probe = () => f.rows(f.u.dev2, "insert into sprints (project_id, workspace_id, name, start_date, end_date) values ($1,$2,'Role probe',current_date,current_date) returning id", [f.web, f.ws]);
    await f.denied(probe());
    await f.rows(f.u.owner, "update workspace_members set role='project_manager' where workspace_id=$1 and user_id=$2", [f.ws, f.u.dev2]);
    assert.equal((await probe()).length, 1);
    await f.rows(f.u.owner, "update workspace_members set role='developer' where workspace_id=$1 and user_id=$2", [f.ws, f.u.dev2]);
    await f.denied(probe());
  });

  test("an admin cannot touch an owner", async () => {
    await f.denied(f.rows(f.u.admin, "update workspace_members set role='developer' where workspace_id=$1 and user_id=$2 returning user_id", [f.ws, f.u.owner]).then((r) => { if (!r.length) throw new Error("permission refused"); }));
    await f.denied(f.rows(f.u.admin, "select remove_member($1,$2)", [f.ws, f.u.owner]));
  });

  test("removal cuts access but deletes nothing the person made", async () => {
    const mine = await f.task(f.u.dev2, f.web, "Made before leaving");
    await f.rows(f.u.owner, "select remove_member($1,$2)", [f.ws, f.u.dev2]);
    assert.equal(await f.count(f.u.dev2, "tasks"), 0);
    assert.equal(await f.count(f.u.dev2, "projects"), 0);
    assert.equal((await f.one(f.u.owner, "select reporter_id from tasks where id=$1", [mine])).reporter_id, f.u.dev2);
    assert.equal((await f.db.query("select 1 from auth.users where id=$1", [f.u.dev2])).rows.length, 1);
    await f.rows(f.u.owner, "select reactivate_member($1,$2)", [f.ws, f.u.dev2]);
    assert.ok(await f.count(f.u.dev2, "tasks") > 0);
  });
});

describe("closing a bug without a fix", () => {
  const move = (by: string, bug: string, to: string, comment = "", original: string | null = null) =>
    f.rows(by, "select transition_bug($1,$2,$3,null,$4)", [bug, to, comment, original]);
  const read = async (bug: string) => (await f.rows(f.u.owner, "select status, duplicate_of_id from bugs where id = $1", [bug]))[0] as { status: string; duplicate_of_id: string | null };

  test("rejecting and marking duplicate need triage rights, a reason and a different original", async () => {
    const original = await f.bug(f.u.owner), copy = await f.bug(f.u.owner), other = await f.bug(f.u.owner);
    await assert.rejects(move(f.u.dev, other, "rejected", "Not a bug"));
    await assert.rejects(move(f.u.qa, other, "rejected"));
    await move(f.u.qa, other, "rejected", "Not reproducible");
    assert.equal((await read(other)).status, "rejected");
    await assert.rejects(move(f.u.qa, copy, "duplicate", "Same report", copy));
    await move(f.u.qa, copy, "duplicate", "Same report", original);
    assert.deepEqual(await read(copy), { status: "duplicate", duplicate_of_id: original });
  });
});
