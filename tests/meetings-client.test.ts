import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { as, createDb, createUser, migrate } from "./helpers/db";
import { createFixture, type Fixture } from "./helpers/fixture";

let f: Fixture;
before(async () => { f = await createFixture(); });

const server = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await f.db.query<T>(sql, params)).rows;
type Row = { user_id: string; method: string; status: string; sequence: number; ever_sent: boolean };
const invites = (meeting: string) => server<Row>("select user_id, method, status, sequence, ever_sent from meeting_invitations where meeting_id=$1", [meeting]);
const of = async (meeting: string, user: string) => (await invites(meeting)).find((r) => r.user_id === user);
const delivered = (meeting: string) => server("update meeting_invitations set status='sent', ever_sent=true where meeting_id=$1", [meeting]);
const save = (meeting: string, people: string[], change: object = {}) => f.rows(f.u.owner, "select save_meeting($1,$2,$3,$4)",
  [meeting, f.ws, JSON.stringify({ project_id: f.web, title: "Sync", starts_at: "2031-01-01T10:00:00Z", ends_at: "2031-01-01T11:00:00Z", ...change }), people]);

describe("meeting invitations", () => {
  test("scheduling queues one invitation per participant, and none for the organizer", async () => {
    const meeting = await f.meeting(f.u.owner, [f.u.dev, f.u.dev2]);
    const rows = await invites(meeting);
    assert.deepEqual(rows.map((r) => r.user_id).sort(), [f.u.dev, f.u.dev2].sort());
    assert.ok(rows.every((r) => r.method === "REQUEST" && r.status === "queued" && r.sequence === 0));
    const outbox = await server("select 1 from email_outbox where kind='meeting_invite' and data->>'link' like '%' || $1", [meeting]);
    assert.equal(outbox.length, 0, "no second email from the notification queue");
  });

  test("each waiting invitation can be claimed only once", async () => {
    const meeting = await f.meeting(f.u.owner, [f.u.dev, f.u.dev2]);
    assert.equal((await server("select * from claim_meeting_invites($1)", [meeting])).length, 2);
    assert.equal((await server("select * from claim_meeting_invites($1)", [meeting])).length, 0);
  });

  test("changes are sent again with a higher sequence; nothing else is", async () => {
    const meeting = await f.meeting(f.u.owner, [f.u.dev]);
    await delivered(meeting);
    await save(meeting, [f.u.dev]);
    await f.rows(f.u.dev, "update meeting_participants set response='accepted' where meeting_id=$1 and user_id=$2", [meeting, f.u.dev]);
    assert.equal((await of(meeting, f.u.dev))!.status, "sent");
    await save(meeting, [f.u.dev], { starts_at: "2031-01-02T10:00:00Z", ends_at: "2031-01-02T11:00:00Z" });
    const row = (await of(meeting, f.u.dev))!;
    assert.deepEqual([row.method, row.status, row.sequence], ["REQUEST", "queued", 1]);
  });

  test("a removed or cancelled attendee is told only if an invitation reached them", async () => {
    const meeting = await f.meeting(f.u.owner, [f.u.dev, f.u.dev2]);
    await server("update meeting_invitations set status='sent', ever_sent=true where meeting_id=$1 and user_id=$2", [meeting, f.u.dev]);
    await save(meeting, [f.u.qa]);
    assert.equal((await of(meeting, f.u.dev))!.method, "CANCEL");
    assert.equal(await of(meeting, f.u.dev2), undefined);
    assert.equal((await of(meeting, f.u.qa))!.method, "REQUEST");
    await delivered(meeting);
    await f.rows(f.u.owner, "update meetings set status='cancelled' where id=$1", [meeting]);
    assert.deepEqual([(await of(meeting, f.u.qa))!.method, (await of(meeting, f.u.qa))!.status], ["CANCEL", "queued"]);
  });

  test("deleting a meeting cancels it in calendars", async () => {
    const meeting = await f.meeting(f.u.owner, [f.u.dev]);
    await delivered(meeting);
    await f.rows(f.u.owner, "select soft_delete('meeting', $1, '')", [meeting]);
    assert.deepEqual([(await of(meeting, f.u.dev))!.method, (await of(meeting, f.u.dev))!.status], ["CANCEL", "queued"]);
  });

  test("statuses are private, read-only, and only an editor may retry", async () => {
    const meeting = await f.meeting(f.u.owner, [f.u.dev, f.u.dev2]);
    const visible = (uid: string) => f.count(uid, "meeting_invitations", "meeting_id=$1", [meeting]);
    assert.deepEqual([await visible(f.u.owner), await visible(f.u.dev), await visible(f.u.rival), await visible(f.u.nobody)], [2, 1, 0, 0]);
    await f.denied(f.rows(f.u.dev, "update meeting_invitations set status='sent' where meeting_id=$1", [meeting]));
    await f.denied(f.rows(f.u.owner, "select * from claim_meeting_invites($1)", [meeting]));
    await server("update meeting_invitations set status='failed' where meeting_id=$1", [meeting]);
    await f.denied(f.rows(f.u.dev, "select retry_meeting_invites($1)", [meeting]));
    await f.denied(f.rows(f.u.rival, "select retry_meeting_invites($1)", [meeting]));
    assert.equal((await f.one(f.u.owner, "select retry_meeting_invites($1) n", [meeting])).n, 2);
    assert.equal((await f.one(f.u.dev, "select can_send_meeting_invites($1) ok", [meeting])).ok, false);
  });
});

describe("multiple clients per project", () => {
  let second = "";
  before(async () => {
    second = f.u.client2 = await createUser(f.db, "client2@test.dev");
    await f.join("client2", f.ws, f.u.owner, "client", [f.secret]);
  });
  const clients = async (project: string) => (await server<{ user_id: string }>(
    "select pm.user_id from project_members pm join workspace_members wm using (workspace_id, user_id) where pm.project_id=$1 and wm.role='client'", [project])).map((r) => r.user_id);

  test("admins can add multiple client accounts when creating a project or adding people", async () => {
    const project = (await f.one(f.u.owner, "select create_project($1,$2,$3) id", [f.ws, JSON.stringify({ name: "Clients", key: "CLT" }), [f.u.client, second]])).id;
    assert.deepEqual(new Set(await clients(project)), new Set([f.u.client, second]));
    await f.rows(f.u.owner, "insert into project_members (project_id, workspace_id, user_id) values ($1,$2,$3)", [f.web, f.ws, second]);
    assert.deepEqual(new Set(await clients(f.web)), new Set([f.u.client, second]));
  });

  test("invitations for the same project can be pending and accepted by different clients", async () => {
    const users = await Promise.all(["first", "other"].map(async (name) => {
      const email = `${name}@test.dev`;
      const id = await createUser(f.db, email);
      const { r } = await f.one(f.u.owner, "select create_invitation($1,$2,'client',$3) r", [f.ws, email, [f.web]]);
      return { id, token: r.token };
    }));
    for (const { id, token } of users) {
      await f.rows(id, "select accept_invitation($1)", [token]);
      assert.ok((await clients(f.web)).includes(id));
    }
  });

  test("the project form changes only the specified accounts and only for admins", async () => {
    const edit = (by: string, add: string[], remove: string[]) =>
      f.rows(by, "select update_project_clients($1,$2,$3)", [f.web, add, remove]);
    for (const who of [f.u.pm, f.u.dev, f.u.rival]) await f.denied(edit(who, [], [f.u.client]));
    const before = await clients(f.web);
    await assert.rejects(edit(f.u.owner, [f.u.dev2], [f.u.client]), /Client role/);
    assert.deepEqual(new Set(await clients(f.web)), new Set(before));
    await f.rows(f.u.owner, "update workspace_members set role='client' where workspace_id=$1 and user_id=$2", [f.ws, f.u.dev2]);
    await edit(f.u.admin, [second], [f.u.client]);
    assert.deepEqual(new Set(await clients(f.web)), new Set([...before.filter((id) => id !== f.u.client), f.u.dev2]));
    assert.equal(await f.count(f.u.client, "projects", "id=$1", [f.web]), 0);
    assert.equal(await f.count(f.u.owner, "workspace_members", "workspace_id=$1 and user_id=$2 and deactivated_at is null", [f.ws, f.u.client]), 1, "the account and membership stay");
    assert.equal(await f.count(second, "projects", "id=$1", [f.web]), 1);
    assert.equal(await f.count(f.u.dev2, "projects", "id=$1", [f.web]), 1);
  });

  test("workspace assignment grants only the selected projects to the selected clients", async () => {
    const project = await f.project(f.u.owner, f.ws, "BULK");
    const other = await f.project(f.u.owner, f.ws, "OTHER");
    const internal = await f.task(f.u.owner, project, "Internal work");
    const accounts = [f.u.client, second];
    const assign = (by: string, projects: string[], users = accounts) =>
      f.rows(by, "select assign_workspace_clients($1,$2,$3)", [f.ws, users, projects]);

    await f.denied(assign(f.u.pm, [f.web]));
    await assert.rejects(assign(f.u.admin, [project, f.rivalProject]), /projects from this workspace/);
    await assert.rejects(assign(f.u.admin, [project], [...accounts, f.u.dev]), /Client role/);
    assert.deepEqual(await clients(project), []);

    await assign(f.u.admin, [f.web, project]);
    await assign(f.u.admin, [project, f.web, project]);
    assert.deepEqual(new Set(await clients(project)), new Set(accounts));
    for (const account of accounts) {
      assert.equal(await f.count(account, "projects", "id in ($1,$2)", [f.web, project]), 2);
      assert.equal(await f.count(account, "projects", "id=$1", [other]), 0);
      assert.equal(await f.count(account, "tasks", "id=$1", [internal]), 0);
    }
  });

  test("upgrading keeps projects that already have several clients", async () => {
    const db = await createDb("20261206");
    const owner = await createUser(db, "o@test.dev"), a = await createUser(db, "a@test.dev"), b = await createUser(db, "b@test.dev");
    const [{ id: ws }] = await as<{ id: string }>(db, owner, "select create_workspace('Old') id");
    const [{ id: project }] = await as<{ id: string }>(db, owner, "select create_project($1,$2) id", [ws, JSON.stringify({ name: "Legacy", key: "OLD" })]);
    for (const [user, email] of [[a, "a@test.dev"], [b, "b@test.dev"]]) {
      const [{ r }] = await as<{ r: { token: string } }>(db, owner, "select create_invitation($1,$2,'client',$3) r", [ws, email, [project]]);
      await as(db, user, "select accept_invitation($1)", [r.token]);
    }
    await migrate(db, "20261206");
    const { rows } = await db.query("select 1 from project_members where project_id=$1 and user_id in ($2,$3)", [project, a, b]);
    assert.equal(rows.length, 2);
    await as(db, owner, "select update_project_clients($1,$2,$3)", [project, [], [b]]);
    assert.equal((await db.query("select 1 from project_members where project_id=$1 and user_id in ($2,$3)", [project, a, b])).rows.length, 1);
  });
});
