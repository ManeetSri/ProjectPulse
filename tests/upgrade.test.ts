import assert from "node:assert/strict";
import { test } from "node:test";
import { as, createDb, createUser, migrate } from "./helpers/db";

const NEW = "20261203";

test("upgrading a database that already holds data keeps it and its access rules", async () => {
  const db = await createDb(NEW);
  const u: Record<string, string> = {};
  for (const k of ["owner", "dev", "client"]) u[k] = await createUser(db, `${k}@test.dev`);
  const one = async (uid: string, sql: string, p: unknown[] = []) => (await as(db, uid, sql, p))[0];

  // Data created with the previous schema, the way the previous app created it.
  const ws = (await one(u.owner, "select create_workspace('Old Space') id")).id;
  const second = (await one(u.owner, "select create_workspace('Old Space') id")).id;
  await as(db, u.owner, `update workspaces set settings='{"permissions":{"developers_can_create_tasks":false},"workflow":{"taskLabels":{"todo":"Ready"}}}' where id=$1`, [ws]);
  const project = (await one(u.owner, `select create_project($1,'{"name":"Legacy","key":"LEG"}') id`, [ws])).id;
  for (const [k, role] of [["dev", "developer"], ["client", "client"]]) {
    const { r } = await one(u.owner, "select create_invitation($1,$2,$3,$4) r", [ws, `${k}@test.dev`, role, [project]]);
    await as(db, u[k], "select accept_invitation($1)", [r.token]);
  }
  const task = (await one(u.owner, "insert into tasks (project_id,title,assignee_id) values ($1,'Old task',$2) returning id", [project, u.dev])).id;
  const bug = (await one(u.client, "insert into bugs (project_id,title) values ($1,'Old bug') returning id", [project])).id;
  const files = { task: `${ws}/${project}/tasks/${task}/a_spec.pdf`, shared: `${ws}/${project}/bugs/${bug}/b_shot.png`, internal: `${ws}/${project}/bugs/${bug}/c_log.txt` };
  const put = (uid: string, path: string) => as(db, uid, "insert into storage.objects (bucket_id,name,owner_id) values ('attachments',$1,$2)", [path, uid]);
  await put(u.dev, files.task);
  await as(db, u.dev, "insert into task_attachments (task_id,file_name,storage_path,size_bytes) values ($1,'spec.pdf',$2,5)", [task, files.task]);
  await put(u.client, files.shared);
  await as(db, u.client, "insert into bug_attachments (bug_id,file_name,storage_path,size_bytes,is_internal) values ($1,'shot.png',$2,5,false)", [bug, files.shared]);
  await put(u.dev, files.internal);
  await as(db, u.dev, "insert into bug_attachments (bug_id,file_name,storage_path,size_bytes,is_internal) values ($1,'log.txt',$2,5,true)", [bug, files.internal]);

  const snapshot = async () => (await db.query<Record<string, number>>(
    "select (select count(*)::int from workspaces) w, (select count(*)::int from workspace_members) m, (select count(*)::int from projects) p, (select count(*)::int from tasks) t, (select count(*)::int from bugs) b, (select count(*)::int from activity_logs) a, (select count(*)::int from storage.objects) o")).rows[0];
  const before = await snapshot();

  await db.exec("alter table storage.objects add column if not exists metadata jsonb");
  await migrate(db, NEW);

  assert.deepEqual(await snapshot(), before, "no records are lost");
  const roles = await as(db, u.owner, "select role from workspace_members where user_id=$1", [u.owner]);
  assert.deepEqual(roles.map((r) => r.role), ["owner", "owner"]);
  const slugs = (await as(db, u.owner, "select slug from workspaces where id in ($1,$2) order by slug", [ws, second])).map((r) => r.slug);
  assert.deepEqual(slugs, ["old-space", "old-space-2"]);

  const settings = (await one(u.owner, "select settings from workspaces where id=$1", [ws])).settings;
  assert.deepEqual(settings, { workflow: { taskLabels: { todo: "Ready" } } });
  await assert.rejects(as(db, u.dev, "insert into tasks (project_id,title) values ($1,'blocked')", [project]), /row-level security/);

  const moved = await as(db, u.owner, "select file_name, visibility, bucket, entity_type from attachments order by file_name");
  assert.deepEqual(moved.map((a) => [a.file_name, a.visibility, a.bucket, a.entity_type]), [
    ["log.txt", "project", "attachments", "bug"], ["shot.png", "client", "attachments", "bug"], ["spec.pdf", "project", "attachments", "task"]]);
  const fetchable = async (uid: string) => (await as(db, uid, "select name from storage.objects order by name")).length;
  assert.equal(await fetchable(u.dev), 3);
  assert.equal(await fetchable(u.client), 1);
  assert.equal((await as(db, u.client, "select * from tasks")).length, 0);
  assert.equal((await as(db, u.dev, "select title from tasks")).length, 1);
});
