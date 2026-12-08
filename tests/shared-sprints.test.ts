/** One sprint across several projects: created and run together, while each project keeps its own part. */
import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { allowWorkspaces, as, createDb, createUser, migrate } from "./helpers/db";
import { createFixture, type Fixture } from "./helpers/fixture";

let f: Fixture;
before(async () => { f = await createFixture(); });

type Part = { id: string; project_id: string; status: string; name: string; group_id: string | null; deleted_at: string | null; report: { committed_tasks: number; tasks: { title: string }[] } | null };
const server = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await f.db.query<T>(sql, params)).rows;
const parts = (sprint: string) => server<Part>("select s.* from sprints s join sprints one on one.id = $1 and (s.id = one.id or s.group_id = one.group_id) order by s.project_id = $2 desc", [sprint, f.web]);
const create = async (by: string, name: string, projects: string[]) =>
  (await f.one(by, "select create_shared_sprint($1,$2,$3,'Ship it','2031-01-06','2031-01-19') id", [f.ws, projects, name])).id as string;
const status = (by: string, sprint: string, to: string) => f.rows(by, "select set_shared_sprint_status($1,$2)", [sprint, to]);
const states = async (sprint: string) => (await parts(sprint)).map((p) => p.status);
const planned = async (sprint: string, title: string) => (await f.one(f.u.owner, "insert into tasks (project_id,title,sprint_id) values ($1,$2,$3) returning id", [(await server<Part>("select * from sprints where id=$1", [sprint]))[0].project_id, title, sprint])).id as string;
const task = async (id: string) => (await server<{ sprint_id: string | null; status: string }>("select sprint_id, status from tasks where id=$1", [id]))[0];

describe("creating", () => {
  let launch: string;
  test("makes one part per project, and each person reads only theirs", async () => {
    launch = await create(f.u.owner, "Launch", [f.web, f.secret]);
    const [web, secret] = await parts(launch);
    assert.deepEqual([web.project_id, secret.project_id, web.name, secret.name], [f.web, f.secret, "Launch", "Launch"]);
    assert.ok(web.group_id && web.group_id === secret.group_id);
    assert.equal(await f.count(f.u.dev, "sprints", "group_id=$1", [web.group_id]), 1);
    assert.equal(await f.count(f.u.owner, "sprints", "group_id=$1", [web.group_id]), 2);
    assert.equal(await f.count(f.u.client, "sprints", "group_id=$1", [web.group_id]), 0);
    const info = async (who: string, id: string) => (await f.one(who, "select sprint_share_info($1) i", [id])).i;
    assert.deepEqual(await info(f.u.dev, web.id), { can_manage: false, hidden: true });
    assert.deepEqual(await info(f.u.pm, web.id), { can_manage: false, hidden: true });
    assert.deepEqual(await info(f.u.owner, web.id), { can_manage: true, hidden: false });
    assert.equal(await info(f.u.client, web.id), null);
    assert.equal(await info(f.u.dev, secret.id), null);
  });

  test("a link to another project's part leads to the viewer's own, and tells outsiders nothing", async () => {
    const [web, secret] = await parts(launch);
    const mine = async (who: string) => (await f.one(who, "select my_sprint_part($1) id", [secret.id])).id;
    assert.equal(await mine(f.u.dev), web.id);
    for (const who of [f.u.client, f.u.rival, f.u.nobody]) assert.equal(await mine(who), null);
  });

  test("needs sprint rights on every project, all in this workspace", async () => {
    await assert.rejects(create(f.u.pm, "Mine and theirs", [f.web, f.secret]), /sprints you manage/);
    for (const who of [f.u.dev, f.u.qa, f.u.client, f.u.rival]) await assert.rejects(create(who, "No", [f.web, f.secret]), /sprints you manage/);
    await assert.rejects(create(f.u.owner, "Across", [f.web, f.rivalProject]), /sprints you manage|open projects/);
    await assert.rejects(create(f.u.owner, "Alone", [f.web, f.web]), /two projects/);
  });

  test("parts cannot be written one at a time", async () => {
    const [web] = await parts(launch);
    await assert.rejects(f.rows(f.u.owner, "insert into sprints (project_id,name,start_date,end_date,group_id) values ($1,'Sneak','2031-01-01','2031-01-02',$2)", [f.web, web.group_id]), /for all its projects/);
    for (const change of ["name='Mine now'", "status='active'", "end_date='2031-02-01'", "group_id=null"]) {
      await assert.rejects(f.rows(f.u.pm, `update sprints set ${change} where id=$1`, [web.id]), /several projects|moved between/, change);
    }
    await assert.rejects(f.rows(f.u.pm, "select complete_sprint($1)", [web.id]), /several projects/);
    await assert.rejects(f.rows(f.u.pm, "select * from sprint_groups"), /permission denied/);
    await assert.rejects(status(f.u.pm, web.id, "active"), /cannot manage/);
    await assert.rejects(f.rows(f.u.pm, "select soft_delete('sprint',$1)", [web.id]), /permission/);
  });
});

describe("running", () => {
  let alpha: string, beta: string, webTask: string, secretTask: string, doneTask: string;
  before(async () => {
    // The manager and a developer now work on both projects.
    for (const who of [f.u.pm, f.u.dev]) await f.rows(f.u.owner, "insert into project_members (project_id,workspace_id,user_id) values ($1,$2,$3)", [f.secret, f.ws, who]);
    alpha = await create(f.u.pm, "Alpha", [f.web, f.secret]);
    beta = await create(f.u.pm, "Beta", [f.web, f.secret]);
    const [web, secret] = await parts(alpha);
    webTask = await planned(web.id, "Web work");
    secretTask = await planned(secret.id, "Hidden work");
    doneTask = await planned(web.id, "Finished");
    await f.rows(f.u.owner, "update tasks set status='done' where id=$1", [doneTask]);
  });

  test("a task joins only its own project's part", async () => {
    const [, secret] = await parts(alpha);
    await assert.rejects(f.rows(f.u.owner, "update tasks set sprint_id=$2 where id=$1", [webTask, secret.id]));
  });

  test("starting starts every part, and tells each person once", async () => {
    await server("delete from notifications");
    await status(f.u.pm, alpha, "active");
    assert.deepEqual(await states(alpha), ["active", "active"]);
    const told = await server<{ title: string }>("select title from notifications where user_id=$1 and type='sprint'", [f.u.dev]);
    assert.deepEqual(told.map((n) => n.title), ["Sprint started: Alpha"]);
  });

  test("starting is all or nothing, naming the project in the way", async () => {
    const solo = (await f.one(f.u.owner, "insert into sprints (project_id,name,start_date,end_date,status) values ($1,'Solo','2031-01-01','2031-01-14','planned') returning id", [f.secret])).id as string;
    await assert.rejects(status(f.u.pm, beta, "active"), /Project (SEC|WEB) already has an active sprint/);
    assert.deepEqual(await states(beta), ["planned", "planned"]);
    await f.rows(f.u.owner, "select soft_delete('sprint',$1)", [solo]);
  });

  test("editing changes every part", async () => {
    await f.rows(f.u.pm, "select update_shared_sprint($1,'Beta two','Goal','2031-02-02','2031-02-15')", [beta]);
    assert.deepEqual((await parts(beta)).map((p) => p.name), ["Beta two", "Beta two"]);
  });

  test("completing gives each project its own report and carries work to its own part", async () => {
    await assert.rejects(f.rows(f.u.pm, "select complete_shared_sprint($1,$2)", [alpha, alpha]), /another open sprint/);
    await f.rows(f.u.pm, "select complete_shared_sprint($1,$2)", [alpha, beta]);
    const [web, secret] = await parts(alpha);
    assert.deepEqual([web.status, secret.status], ["completed", "completed"]);
    assert.deepEqual(web.report!.tasks.map((t) => t.title).sort(), ["Finished", "Web work"]);
    assert.deepEqual(secret.report!.tasks.map((t) => t.title), ["Hidden work"]);
    const [nextWeb, nextSecret] = await parts(beta);
    assert.deepEqual([(await task(webTask)).sprint_id, (await task(secretTask)).sprint_id], [nextWeb.id, nextSecret.id]);
    assert.equal((await task(doneTask)).sprint_id, web.id);
    await assert.rejects(f.rows(f.u.pm, "select add_sprint_projects($1,$2)", [alpha, [f.rivalProject]]), /completed/);
    await assert.rejects(f.rows(f.u.pm, "select soft_delete('sprint',$1)", [web.id]), /history/);
  });
});

describe("adding projects", () => {
  test("turns an ordinary sprint into a shared one, in the same state", async () => {
    const third = (await f.one(f.u.owner, "select create_project($1,$2) id", [f.ws, JSON.stringify({ name: "Project APP", key: "APP" })])).id as string;
    const id = (await f.one(f.u.owner, "insert into sprints (project_id,name,start_date,end_date,status) values ($1,'Grow','2031-03-03','2031-03-16','active') returning id", [third])).id as string;
    await assert.rejects(f.rows(f.u.pm, "select add_sprint_projects($1,$2)", [id, [f.web]]), /cannot manage/);
    await f.rows(f.u.owner, "select add_sprint_projects($1,$2)", [id, [f.web]]);
    const rows = await parts(id);
    assert.deepEqual(rows.map((p) => [p.name, p.status]), [["Grow", "active"], ["Grow", "active"]]);
    assert.ok(rows[0].group_id && rows[0].group_id === rows[1].group_id);
    await assert.rejects(f.rows(f.u.owner, "select add_sprint_projects($1,$2)", [id, [f.web]]), /already in this sprint/);
  });
});

describe("trash", () => {
  let shared: string, mine: string;
  before(async () => {
    shared = await create(f.u.owner, "Disposable", [f.web, f.secret]);
    mine = await planned((await parts(shared))[0].id, "Planned in it");
  });

  test("deletes and restores every part, listing it once", async () => {
    await f.rows(f.u.owner, "select soft_delete('sprint',$1)", [shared]);
    assert.ok((await parts(shared)).every((p) => p.deleted_at));
    assert.deepEqual(await task(mine), { sprint_id: null, status: "backlog" });
    const listed = (await f.rows(f.u.owner, "select * from list_trash($1)", [f.ws])).filter((r) => String(r.name).startsWith("Disposable"));
    assert.deepEqual(listed.map((r) => [r.name, r.project_id]), [["Disposable (several projects)", null]]);
    await f.rows(f.u.owner, "select restore_record('sprint',$1)", [listed[0].id]);
    assert.ok((await parts(shared)).every((p) => !p.deleted_at));
    assert.equal((await task(mine)).sprint_id, (await parts(shared))[0].id);
  });

  test("waits for a trashed project before restoring", async () => {
    await f.rows(f.u.owner, "select soft_delete('sprint',$1)", [shared]);
    await f.rows(f.u.owner, "select soft_delete('project',$1)", [f.secret]);
    await assert.rejects(f.rows(f.u.owner, "select restore_record('sprint',$1)", [shared]), /Restore the project first/);
    await f.rows(f.u.owner, "select restore_record('project',$1)", [f.secret]);
    await f.rows(f.u.owner, "select restore_record('sprint',$1)", [shared]);
  });

  test("permanent deletion of one project takes only its part", async () => {
    const extra = (await f.one(f.u.owner, "select create_project($1,$2) id", [f.ws, JSON.stringify({ name: "Project TMP", key: "TMP" })])).id as string;
    // The web part is the one that stays, so it is the one asked about afterwards.
    const id = (await parts(await create(f.u.owner, "Survivor", [f.web, extra])))[0].id;
    await f.rows(f.u.owner, "select soft_delete('project',$1)", [extra]);
    await server("update projects set deleted_at = now() - interval '31 days' where id=$1", [extra]);
    await f.rows(f.u.owner, "select purge_record('project',$1,'DELETE')", [extra]);
    assert.deepEqual((await parts(id)).map((p) => p.project_id), [f.web]);
    await f.rows(f.u.owner, "select update_shared_sprint($1,'Survivor','','2031-04-07','2031-04-20')", [id]);
  });

  test("permanent deletion of the sprint takes every part", async () => {
    const id = await create(f.u.owner, "Gone", [f.web, f.secret]);
    const ids = (await parts(id)).map((p) => p.id);
    await f.rows(f.u.owner, "select soft_delete('sprint',$1)", [id]);
    await server("update sprints set deleted_at = now() - interval '31 days' where id = any($1)", [ids]);
    await f.rows(f.u.owner, "select purge_record('sprint',$1,'DELETE')", [id]);
    assert.equal((await server("select 1 from sprints where id = any($1)", [ids])).length, 0);
  });
});

describe("upgrading", () => {
  test("existing sprints are untouched and still work on their own", async () => {
    const db = await createDb("20261215");
    const owner = await createUser(db, "owner@old.dev");
    await allowWorkspaces(db, owner);
    const one = async (sql: string, params: unknown[] = []) => (await as(db, owner, sql, params))[0];
    const ws = (await one("select create_workspace('Old') id")).id;
    const web = (await one("select create_project($1,$2) id", [ws, JSON.stringify({ name: "Web", key: "WEB" })])).id;
    const sprint = (await one("insert into sprints (project_id,name,start_date,end_date) values ($1,'Old one','2031-01-01','2031-01-14') returning id", [web])).id;
    const before = (await db.query("select id, name, status from sprints")).rows;
    await migrate(db, "20261215");
    assert.deepEqual((await db.query("select id, name, status from sprints")).rows, before);
    await one("update sprints set status='active' where id=$1", [sprint]);
    await one("select complete_sprint($1)", [sprint]);
    assert.equal((await one("select status from sprints where id=$1", [sprint])).status, "completed");
  });
});
