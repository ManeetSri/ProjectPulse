import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { createFixture, type Fixture } from "./helpers/fixture";

let f: Fixture;
before(async () => { f = await createFixture(); });

const insertTask = async (uid: string, extra: Record<string, unknown> = {}, project?: string) => {
  const row: Record<string, unknown> = { project_id: project ?? f.web, title: "Planned", ...extra };
  const keys = Object.keys(row);
  return (await f.one(uid, `insert into tasks (${keys.join(",")}) values (${keys.map((_, i) => `$${i + 1}`).join(",")}) returning id`, Object.values(row))).id as string;
};
const update = async (uid: string, id: string, set: string, params: unknown[] = []) => {
  const rows = await f.rows(uid, `update tasks set ${set} where id=$1 returning id`, [id, ...params]);
  if (!rows.length) throw new Error("permission refused");
};

describe("task types and story points", () => {
  test("defaults and limits are enforced", async () => {
    const id = await insertTask(f.u.dev);
    assert.deepEqual(await f.one(f.u.dev, "select type, story_points from tasks where id=$1", [id]), { type: "task", story_points: null });
    await update(f.u.dev, id, "type='story', story_points=5");
    await f.denied(update(f.u.dev, id, "type='bug'"), /check constraint/);
    await f.denied(update(f.u.dev, id, "story_points=101"), /check constraint/);
    await f.denied(update(f.u.dev, id, "story_points=-1"), /check constraint/);
  });
  test("only the reporter or a manager may re-estimate", async () => {
    const id = await insertTask(f.u.dev);
    await f.denied(update(f.u.dev2, id, "story_points=8"));
    await update(f.u.pm, id, "story_points=8");
  });
});

describe("subtasks", () => {
  test("one level, same project, no cycles", async () => {
    const parent = await insertTask(f.u.dev), child = await insertTask(f.u.dev, { parent_id: parent });
    await f.denied(insertTask(f.u.dev, { parent_id: child }), /cannot have subtasks/);
    await f.denied(update(f.u.dev, parent, "parent_id=$2", [parent]), /own parent/);
    const other = await insertTask(f.u.dev);
    await f.denied(update(f.u.dev, parent, "parent_id=$2", [other]), /has subtasks/);
    await f.denied(insertTask(f.u.dev, { parent_id: parent, type: "epic" }), /epic cannot/);
    const foreign = await insertTask(f.u.owner, {}, f.secret);
    await f.denied(insertTask(f.u.dev, { parent_id: foreign }), /same project|foreign key/);
    const rival = await insertTask(f.u.rival, {}, f.rivalProject);
    await f.denied(insertTask(f.u.dev, { parent_id: rival }), /same project|foreign key/);
  });
  test("purging a parent keeps its subtasks", async () => {
    const parent = await insertTask(f.u.owner), child = await insertTask(f.u.owner, { parent_id: parent });
    await f.rows(f.u.owner, "select soft_delete('task',$1,'x')", [parent]);
    await f.denied(insertTask(f.u.owner, { parent_id: parent }), /same project/);
    assert.equal((await f.one(f.u.owner, "select count(*)::int n from tasks where id=$1", [child])).n, 1);
    await f.db.query("update tasks set deleted_at = now() - interval '90 days' where id=$1", [parent]);
    await f.rows(f.u.owner, "select purge_record('task',$1,'DELETE')", [parent]);
    assert.deepEqual(await f.one(f.u.owner, "select parent_id, project_id is not null kept from tasks where id=$1", [child]), { parent_id: null, kept: true });
  });
});

describe("milestones", () => {
  const make = async (uid: string, extra = "false") => (await f.one(uid, `insert into milestones (project_id,name,client_visible) values ($1,'Beta',${extra}) returning id`, [f.web])).id as string;
  test("managers plan them, the team reads them, other tenants see nothing", async () => {
    const m = await make(f.u.pm);
    await f.denied(make(f.u.dev));
    assert.equal(await f.count(f.u.dev, "milestones", "id=$1", [m]), 1);
    assert.equal(await f.count(f.u.rival, "milestones", "id=$1", [m]), 0);
    assert.equal(await f.count(f.u.client, "milestones"), 0);
    await f.denied(f.rows(f.u.pm, "delete from milestones where id=$1", [m]), /permission denied/);
    await f.denied(f.rows(f.u.pm, "update milestones set project_id=$2 where id=$1", [m, f.secret]), /permission denied/);
  });
  test("linking tasks needs sprint management and stays inside the project", async () => {
    const m = await make(f.u.owner), id = await insertTask(f.u.dev);
    await f.denied(update(f.u.dev, id, "milestone_id=$2", [m]), /permission|milestone/);
    await f.denied(insertTask(f.u.dev, { milestone_id: m }), /manage sprints/);
    await update(f.u.pm, id, "milestone_id=$2", [m]);
    const secretTask = await insertTask(f.u.owner, {}, f.secret);
    await f.denied(update(f.u.owner, secretTask, "milestone_id=$2", [m]), /foreign key/);
    await f.rows(f.u.pm, "update milestones set status='archived' where id=$1", [m]);
    await f.denied(insertTask(f.u.pm, { milestone_id: m }), /Archived/);
  });
  test("clients receive shared milestones as counts only", async () => {
    const hidden = await make(f.u.owner), shared = await make(f.u.owner, "true");
    await insertTask(f.u.owner, { milestone_id: shared, status: "done" });
    await insertTask(f.u.owner, { milestone_id: shared });
    const seen = await f.rows(f.u.client, "select * from client_milestones($1)", [f.web]);
    assert.deepEqual(seen.map((r) => [r.id, Number(r.total), Number(r.done)]), [[shared, 2, 1]]);
    assert.ok(!seen.some((r) => r.id === hidden));
    assert.deepEqual(await f.rows(f.u.rival, "select * from client_milestones($1)", [f.web]), []);
    assert.deepEqual(await f.rows(f.u.client, "select * from client_milestones($1)", [f.secret]), []);
  });
  test("changes are audited and archived workspaces stay read-only", async () => {
    const m = await make(f.u.owner);
    assert.ok(await f.count(f.u.owner, "audit_logs", "action='milestone.created' and entity_id=$1", [m]) === 1);
    await f.rows(f.u.owner, "update workspaces set archived_at=now() where id=$1", [f.ws]);
    await f.denied(f.rows(f.u.owner, "update milestones set name='Late' where id=$1 returning id", [m]).then((r) => { if (!r.length) throw new Error("permission refused"); }));
    await f.rows(f.u.owner, "update workspaces set archived_at=null where id=$1", [f.ws]);
  });
});

describe("sprint completion records story points", () => {
  test("committed and completed points are saved and unfinished work is carried", async () => {
    const s = (await f.one(f.u.pm, "insert into sprints (project_id,workspace_id,name,start_date,end_date,status) values ($1,$2,'Points',current_date,current_date+7,'active') returning id", [f.web, f.ws])).id;
    await insertTask(f.u.pm, { sprint_id: s, story_points: 3, status: "done" });
    const left = await insertTask(f.u.pm, { sprint_id: s, story_points: 5 });
    await insertTask(f.u.pm, { sprint_id: s });
    await f.rows(f.u.pm, "select complete_sprint($1)", [s]);
    const { report } = await f.one(f.u.pm, "select report from sprints where id=$1", [s]);
    assert.deepEqual([report.committed_points, report.completed_points, report.unpointed_tasks, report.carried_tasks], [8, 3, 1, 2]);
    assert.deepEqual(await f.one(f.u.pm, "select sprint_id, status from tasks where id=$1", [left]), { sprint_id: null, status: "backlog" });
  });
});

describe("profile pictures", () => {
  const put = (uid: string, path: string) => f.rows(uid, "insert into storage.objects (bucket_id,name,owner_id) values ('avatars',$1,$2)", [path, uid]);
  const path = (uid: string) => `${uid}/abcdefgh-1234.png`;
  test("people upload only into their own folder and only images", async () => {
    await put(f.u.dev, path(f.u.dev));
    await f.denied(put(f.u.dev, path(f.u.pm)));
    await f.denied(put(f.u.dev, `${f.u.dev}/abcdefgh-1234.svg`));
    await f.rows(f.u.dev, "update profiles set avatar_path=$1 where id=$2", [path(f.u.dev), f.u.dev]);
    await f.denied(f.rows(f.u.pm, "update profiles set avatar_path=$1 where id=$2", [path(f.u.dev), f.u.pm]), /your own upload/);
    assert.deepEqual(await f.rows(f.u.pm, "update profiles set avatar_path='' where id=$1 returning id", [f.u.dev]), []);
  });
  test("pictures are visible to colleagues and nobody else", async () => {
    assert.ok(await f.canFetch(f.u.pm, { bucket: "avatars", path: path(f.u.dev) }));
    assert.ok(!(await f.canFetch(f.u.nobody, { bucket: "avatars", path: path(f.u.dev) })));
    assert.ok(!(await f.canFetch(null, { bucket: "avatars", path: path(f.u.dev) })));
    const gone = await f.rows(f.u.pm, "delete from storage.objects where bucket_id='avatars' and name=$1 returning id", [path(f.u.dev)]);
    assert.deepEqual(gone, []);
    assert.equal((await f.rows(f.u.dev, "delete from storage.objects where bucket_id='avatars' and name=$1 returning id", [path(f.u.dev)])).length, 1);
  });
});

describe("email change", () => {
  test("a confirmed address change reaches the profile", async () => {
    await f.db.query("update auth.users set email='new-qa@test.dev' where id=$1", [f.u.qa]);
    assert.equal((await f.one(f.u.qa, "select email from profiles where id=$1", [f.u.qa])).email, "new-qa@test.dev");
    await f.denied(f.rows(f.u.qa, "update profiles set email='forged@test.dev' where id=$1", [f.u.qa]), /permission denied/);
  });
});

describe("last active", () => {
  test("is recorded on visit and hidden from colleagues without member management", async () => {
    await f.rows(f.u.dev, "select touch_workspace($1)", [f.ws]);
    await f.rows(f.u.pm, "select touch_workspace($1)", [f.ws]);
    await f.rows(f.u.rival, "select touch_workspace($1)", [f.ws]);
    assert.equal(await f.count(f.u.owner, "member_activity", "workspace_id=$1", [f.ws]), 2);
    assert.equal(await f.count(f.u.admin, "member_activity", "workspace_id=$1", [f.ws]), 2);
    assert.equal(await f.count(f.u.pm, "member_activity", "workspace_id=$1", [f.ws]), 1);
    assert.equal(await f.count(f.u.client, "member_activity", "workspace_id=$1", [f.ws]), 0);
    assert.equal(await f.count(f.u.rival, "member_activity", "workspace_id=$1", [f.ws]), 0);
    await f.denied(f.rows(f.u.dev, "update member_activity set last_active_at=now()"), /permission denied/);
  });
});

describe("saved views and dashboard preferences", () => {
  const save = (uid: string, ws: string, name: string, dflt = false) =>
    f.one(uid, "insert into saved_views (workspace_id,page,name,config,is_default) values ($1,'tasks',$2,'{\"q\":\"x\"}',$3) returning id", [ws, name, dflt]);
  test("are private to their author and bound to a workspace they belong to", async () => {
    const a = (await save(f.u.dev, f.ws, "Mine", true)).id;
    assert.equal(await f.count(f.u.owner, "saved_views"), 0);
    assert.deepEqual(await f.rows(f.u.owner, "delete from saved_views where id=$1 returning id", [a]), []);
    await f.denied(save(f.u.rival, f.ws, "Intruder"));
    await f.denied(f.rows(f.u.dev, "insert into saved_views (workspace_id,user_id,page,name) values ($1,$2,'tasks','x')", [f.ws, f.u.pm]), /permission denied/);
    const b = (await save(f.u.dev, f.ws, "Second", true)).id;
    const defaults = await f.rows(f.u.dev, "select id from saved_views where is_default");
    assert.deepEqual(defaults.map((d) => d.id), [b]);
    await f.denied(save(f.u.dev, f.ws, "Second"), /duplicate key/);
  });
  test("dashboard layout is saved per person and workspace", async () => {
    await f.rows(f.u.pm, "insert into dashboard_preferences (workspace_id,layout) values ($1,'{\"hidden\":[\"meetings\"]}') on conflict (workspace_id,user_id) do update set layout=excluded.layout", [f.ws]);
    assert.equal(await f.count(f.u.pm, "dashboard_preferences"), 1);
    assert.equal(await f.count(f.u.owner, "dashboard_preferences"), 0);
    await f.denied(f.rows(f.u.rival, "insert into dashboard_preferences (workspace_id,layout) values ($1,'{}')", [f.ws]));
  });
});

describe("task import", () => {
  const run = (uid: string, rows: object[], project?: string, skip = true) => f.one(uid, "select import_tasks($1,$2,$3) r", [project ?? f.web, JSON.stringify(rows), skip]).then((x) => x.r);
  test("imports valid rows, skips duplicates and reports bad ones", async () => {
    const result = await run(f.u.pm, [
      { title: "Imported one", priority: "high", type: "story", story_points: "3", labels: ["a", "b"], due_date: "2031-02-01" },
      { title: "imported ONE" }, { title: "x" }, { title: "Bad priority", priority: "urgent" }, { title: "Foreign assignee", assignee_id: f.u.rival },
    ]);
    assert.deepEqual([result.created, result.skipped, result.failed.map((r: { row: number }) => r.row)], [1, 1, [3, 4, 5]]);
    const made = await f.one(f.u.pm, "select type, story_points, labels, reporter_id from tasks where title='Imported one'");
    assert.deepEqual(made, { type: "story", story_points: 3, labels: ["a", "b"], reporter_id: f.u.pm });
  });
  test("is limited by the caller's own permissions", async () => {
    await f.denied(run(f.u.client, [{ title: "Nope nope" }]), /permission/);
    await f.denied(run(f.u.rival, [{ title: "Nope nope" }]), /permission/);
    await f.denied(run(f.u.dev, [{ title: "Nope nope" }], f.secret), /permission/);
    const result = await run(f.u.dev, [{ title: "Assign to other", assignee_id: f.u.pm }]);
    assert.equal(result.created, 0);
    assert.match(result.failed[0].message, /assign/);
    await f.denied(run(f.u.pm, []), /between 1 and 500/);
  });
});

describe("invitation email status", () => {
  test("only member managers of that workspace may record delivery", async () => {
    const { r } = await f.one(f.u.owner, "select create_invitation($1,'mail@test.dev','developer','{}') r", [f.ws]);
    await f.denied(f.rows(f.u.pm, "select record_invitation_email($1)", [r.id]), /permission/);
    await f.denied(f.rows(f.u.rival, "select record_invitation_email($1)", [r.id]), /permission/);
    await f.rows(f.u.admin, "select record_invitation_email($1,'Provider refused')", [r.id]);
    assert.deepEqual(await f.one(f.u.owner, "select email_error, email_sent_at from workspace_invitations where id=$1", [r.id]), { email_error: "Provider refused", email_sent_at: null });
    await f.rows(f.u.admin, "select record_invitation_email($1)", [r.id]);
    assert.ok((await f.one(f.u.owner, "select email_sent_at from workspace_invitations where id=$1", [r.id])).email_sent_at);
  });
});

describe("invitation lifecycle", () => {
  const invite = async (email: string, role = "developer") => (await f.one(f.u.owner, "select create_invitation($1,$2,$3,$4) r", [f.ws, email, role, [f.web]])).r;
  test("expired, revoked, reused and mismatched links are all refused", async () => {
    const accept = (uid: string, token: string) => f.rows(uid, "select accept_invitation($1)", [token]);
    const a = await invite("nobody@test.dev");
    await f.denied(accept(f.u.rival, a.token), /different email/);
    await f.db.query("update workspace_invitations set expires_at = now() - interval '1 day' where id=$1", [a.id]);
    await f.denied(accept(f.u.nobody, a.token), /expired/);
    const b = await invite("nobody@test.dev");
    await f.rows(f.u.owner, "update workspace_invitations set revoked_at=now() where id=$1", [b.id]);
    await f.denied(accept(f.u.nobody, b.token), /revoked/);
    const c = await invite("nobody@test.dev");
    await accept(f.u.nobody, c.token);
    assert.equal(await f.count(f.u.nobody, "projects", "id=$1", [f.web]), 1);
    assert.equal(await f.count(f.u.nobody, "projects", "id=$1", [f.secret]), 0);
    assert.equal((await f.one(f.u.nobody, "select role from workspace_members where user_id=$1 and workspace_id=$2", [f.u.nobody, f.ws])).role, "developer");
    await f.denied(accept(f.u.nobody, c.token), /already been used/);
    await f.denied(invite("nobody@test.dev"), /already a member/);
    await f.denied(f.rows(f.u.owner, "select accept_invitation('not-a-token')"), /not found/);
  });
});

describe("export", () => {
  test("includes milestones and the new task fields, within the chosen scope", async () => {
    await f.rows(f.u.owner, "insert into milestones (project_id,name) values ($1,'Secret goal')", [f.secret]);
    const job = (await f.one(f.u.owner, "select create_export($1,'json',$2) id", [f.ws, JSON.stringify({ project_ids: [f.web], categories: ["tasks", "milestones"] })])).id;
    await f.rows(f.u.owner, "select start_export($1)", [job]);
    const { d } = await f.one(f.u.owner, "select export_data($1) d", [job]);
    assert.ok(d.milestones.length > 0);
    assert.ok(d.milestones.every((m: { project_id: string }) => m.project_id === f.web));
    assert.ok("story_points" in d.tasks[0] && "parent_id" in d.tasks[0] && "type" in d.tasks[0]);
    await f.denied(f.rows(f.u.dev, "select export_data($1)", [job]), /permission/);
    await f.denied(f.rows(f.u.owner, "select app.export_data_core($1)", [job]), /permission denied/);
  });
});
