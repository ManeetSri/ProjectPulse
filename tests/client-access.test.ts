/** A client is given the whole workspace or chosen projects, and the database holds to it. */
import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { allowWorkspaces, as, createDb, createUser, migrate } from "./helpers/db";
import { createFixture, type Fixture } from "./helpers/fixture";

let f: Fixture;
before(async () => {
  f = await createFixture();
  f.u.clientB = await createUser(f.db, "clientB@test.dev");
  await f.join("clientB", f.ws, f.u.owner, "client", []);
});

const server = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await f.db.query<T>(sql, params)).rows;
const sees = async (user: string) => (await f.rows(user, "select id from projects where workspace_id=$1", [f.ws])).map((r) => r.id as string).sort();
const every = async () => (await server<{ id: string }>("select id from projects where workspace_id=$1 and deleted_at is null", [f.ws])).map((r) => r.id).sort();
const memberships = async (user: string) => (await server<{ project_id: string }>("select project_id from project_members where workspace_id=$1 and user_id=$2", [f.ws, user])).map((r) => r.project_id).sort();
const flag = async (user: string) => (await server<{ on: boolean }>("select client_all_projects as on from workspace_members where workspace_id=$1 and user_id=$2", [f.ws, user]))[0].on;
const notices = async (user: string) => (await server<{ title: string }>("select title from notifications where user_id=$1 order by title", [user])).map((r) => r.title);
const quiet = () => server("delete from notifications");
const access = (by: string, user: string, all: boolean, add: string[] = [], remove: string[] = []) =>
  f.rows(by, "select set_client_access($1,$2,$3,$4,$5)", [f.ws, user, all, add, remove]);
const project = async (by: string, key: string, people: string[] = []) =>
  (await f.one(by, "select create_project($1,$2,$3) id", [f.ws, JSON.stringify({ name: `Project ${key}`, key }), people])).id as string;
const remove = (user: string) => f.rows(f.u.owner, "select remove_member($1,$2)", [f.ws, user]);

describe("whole-workspace access", () => {
  test("is switched on by an admin, with one notice", async () => {
    assert.deepEqual(await sees(f.u.client), [f.web]);
    await quiet();
    await access(f.u.owner, f.u.client, true);
    assert.deepEqual(await sees(f.u.client), await every());
    assert.deepEqual(await notices(f.u.client), ["You can now see every project in this workspace"]);
  });

  test("reaches new projects, even when the client is also ticked, with one notice each", async () => {
    await quiet();
    const id = await project(f.u.admin, "NEW", [f.u.client]);
    assert.ok((await sees(f.u.client)).includes(id));
    assert.deepEqual(await notices(f.u.client), ["Added to a project: Project NEW"]);
  });

  test("reaches a project made by someone who cannot manage clients", async () => {
    await f.rows(f.u.owner, "select set_role_permission($1,'project_manager','project.create',true)", [f.ws]);
    const id = await project(f.u.pm, "PMS");
    assert.ok((await sees(f.u.client)).includes(id));
  });

  test("shows no more inside a project than before", async () => {
    await f.task(f.u.owner, f.secret, "Internal only");
    assert.equal(await f.count(f.u.client, "tasks", "project_id=$1", [f.secret]), 0);
    assert.equal(await f.count(f.u.client, "sprints", "workspace_id=$1", [f.ws]), 0);
  });

  test("cannot be taken away one project at a time", async () => {
    await assert.rejects(f.rows(f.u.owner, "delete from project_members where project_id=$1 and user_id=$2", [f.secret, f.u.client]), /whole workspace/);
    await assert.rejects(f.rows(f.u.owner, "select update_project_clients($1,$2,$3)", [f.secret, [], [f.u.client]]), /whole workspace/);
  });

  test("only an admin may change it, for this workspace's clients and projects", async () => {
    for (const who of [f.u.pm, f.u.dev, f.u.qa, f.u.client, f.u.rival, f.u.nobody]) {
      await assert.rejects(access(who, f.u.clientB, true), /Only a workspace admin/);
      await assert.rejects(f.rows(who, "select invite_workspace_client($1,'someone@test.dev')", [f.ws]), /Only a workspace admin|permission/);
    }
    await assert.rejects(access(f.u.owner, f.u.dev, true), /active client/);
    await assert.rejects(access(f.u.owner, f.u.client, false, [f.rivalProject]), /from this workspace/);
    for (const sql of ["update workspace_members set client_all_projects=true where user_id=$1", "update workspace_invitations set client_all_projects=true where invited_by=$1"]) {
      await assert.rejects(f.rows(f.u.owner, sql, [f.u.owner]), /permission denied/);
    }
    assert.equal(await flag(f.u.clientB), false);
  });

  test("switching back keeps the projects left ticked, with one notice", async () => {
    await quiet();
    const kept = (await memberships(f.u.client)).filter((id) => id !== f.secret);
    await access(f.u.owner, f.u.client, false, [], [f.secret]);
    assert.equal(await flag(f.u.client), false);
    assert.deepEqual(await memberships(f.u.client), kept);
    assert.deepEqual(await notices(f.u.client), ["The projects you can see have changed"]);
    const later = await project(f.u.owner, "AFTER");
    assert.ok(!(await sees(f.u.client)).includes(later), "new projects are no longer added");
  });

  test("switching back leaves no access waiting on a trashed project", async () => {
    const id = await project(f.u.owner, "BIN");
    await access(f.u.owner, f.u.clientB, true);
    await f.rows(f.u.owner, "select soft_delete('project',$1)", [id]);
    await access(f.u.owner, f.u.clientB, false);
    await f.rows(f.u.owner, "select restore_record('project',$1)", [id]);
    assert.ok(!(await sees(f.u.clientB)).includes(id));
    assert.ok((await sees(f.u.clientB)).includes(f.web), "the projects left ticked stay");
    await access(f.u.owner, f.u.clientB, false, [], await memberships(f.u.clientB));
  });

  test("chosen projects can be changed in one step", async () => {
    await quiet();
    await access(f.u.owner, f.u.clientB, false, [f.web, f.secret]);
    assert.deepEqual(await sees(f.u.clientB), [f.web, f.secret].sort());
    await access(f.u.owner, f.u.clientB, false, [], [f.web, f.secret]);
    assert.deepEqual(await sees(f.u.clientB), []);
    assert.equal((await notices(f.u.clientB)).length, 2);
    await access(f.u.owner, f.u.clientB, false);
    assert.equal((await notices(f.u.clientB)).length, 2, "nothing changed, nothing said");
  });
});

describe("when a client's membership changes", () => {
  test("a team role takes away everything the setting gave", async () => {
    await access(f.u.owner, f.u.client, true);
    await quiet();
    await f.rows(f.u.owner, "update workspace_members set role='developer' where workspace_id=$1 and user_id=$2", [f.ws, f.u.client]);
    assert.equal(await flag(f.u.client), false);
    assert.deepEqual(await memberships(f.u.client), []);
    assert.deepEqual(await notices(f.u.client), ["Your workspace role is now Developer"]);
    await f.rows(f.u.owner, "update workspace_members set role='client' where workspace_id=$1 and user_id=$2", [f.ws, f.u.client]);
    assert.deepEqual([await flag(f.u.client), await memberships(f.u.client)], [false, []]);
  });

  test("restoring a removed client brings back every project, newer ones too", async () => {
    await access(f.u.owner, f.u.clientB, true);
    await remove(f.u.clientB);
    const meanwhile = await project(f.u.owner, "AWAY");
    assert.ok(!(await memberships(f.u.clientB)).includes(meanwhile));
    await f.rows(f.u.owner, "select reactivate_member($1,$2)", [f.ws, f.u.clientB]);
    assert.deepEqual(await sees(f.u.clientB), await every());
  });
});

describe("invitations", () => {
  let person: string;
  const join = async (sql: string, params: unknown[]) => {
    const { r } = await f.one(f.u.owner, sql, params);
    await f.rows(person, "select accept_invitation($1)", [r.token]);
  };

  test("a whole-workspace invitation gives every project, now and later", async () => {
    person = await createUser(f.db, "new-client@test.dev");
    await join("select invite_workspace_client($1,'new-client@test.dev') r", [f.ws]);
    assert.equal(await flag(person), true);
    assert.deepEqual(await sees(person), await every());
    const later = await project(f.u.owner, "LATE");
    assert.ok((await sees(person)).includes(later));
  });

  test("being invited again with chosen projects does not bring the old setting back", async () => {
    await remove(person);
    await join("select create_invitation($1,'new-client@test.dev','client',$2) r", [f.ws, [f.web]]);
    assert.deepEqual([await flag(person), await memberships(person)], [false, [f.web]]);
  });
});

describe("deleting", () => {
  test("a project a whole-workspace client is on can still be deleted for good", async () => {
    const id = await project(f.u.owner, "GONE");
    assert.ok((await memberships(f.u.clientB)).includes(id));
    await f.rows(f.u.owner, "select soft_delete('project',$1)", [id]);
    await server("update projects set deleted_at = now() - interval '31 days' where id=$1", [id]);
    await f.rows(f.u.owner, "select purge_record('project',$1,'DELETE')", [id]);
    assert.ok(!(await memberships(f.u.clientB)).includes(id));
  });
});

describe("upgrading", () => {
  test("nobody's access changes, and the earlier invitation call still works", async () => {
    const db = await createDb("20261214");
    const owner = await createUser(db, "owner@old.dev"), client = await createUser(db, "client@old.dev");
    await allowWorkspaces(db, owner);
    const one = async (user: string, sql: string, params: unknown[] = []) => (await as(db, user, sql, params))[0];
    const ws = (await one(owner, "select create_workspace('Old') id")).id;
    const web = (await one(owner, "select create_project($1,$2) id", [ws, JSON.stringify({ name: "Web", key: "WEB" })])).id;
    await one(owner, "select create_project($1,$2) id", [ws, JSON.stringify({ name: "Other", key: "OTH" })]);
    const invite = async () => (await one(owner, "select create_invitation($1,'client@old.dev','client',$2) r", [ws, [web]])).r;
    await one(client, "select accept_invitation($1)", [(await invite()).token]);
    const state = async () => (await db.query("select user_id, project_id from project_members order by user_id, project_id")).rows;
    const before = await state();
    await migrate(db, "20261214");
    assert.deepEqual(await state(), before);
    assert.equal((await db.query("select 1 from workspace_members where client_all_projects")).rows.length, 0);
    await one(owner, "select create_invitation($1,'next@old.dev','developer','{}') r", [ws]);
    assert.equal((await as(db, client, "select id from projects")).length, 1);
  });
});
