/** A client is told when work shared with them is finished, and nobody else is. */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { createUser } from "./helpers/db";
import { createFixture, type Fixture } from "./helpers/fixture";

let f: Fixture;
before(async () => {
  f = await createFixture();
  f.u.other = await createUser(f.db, "other@test.dev");
  await f.join("other", f.ws, f.u.owner, "client", [f.secret]);
});

const server = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await f.db.query<T>(sql, params)).rows;
const told = async (user: string) => (await server<{ title: string; link: string }>("select title, link from notifications where user_id=$1 and title like 'Finished:%' order by created_at", [user]));
const quiet = () => server("delete from notifications");
const set = (id: string, sql: string) => f.rows(f.u.pm, `update tasks set ${sql} where id=$1`, [id]);
const shared = async (title: string) => {
  const id = await f.task(f.u.pm, f.web, title);
  await set(id, "client_visible=true");
  return id;
};

test("finishing shared work tells that project's clients, with a way to it", async () => {
  const id = await shared("Checkout page");
  await quiet();
  await set(id, "status='in_progress'");
  assert.equal((await told(f.u.client)).length, 0);
  await set(id, "status='done'");
  const [notice] = await told(f.u.client);
  assert.match(notice.title, /^Finished: WEB-\d+ Checkout page$/);
  assert.equal(notice.link, `/w/${f.ws}/shared/${id}`);
  assert.equal((await told(f.u.other)).length, 0, "a client of another project hears nothing");
  assert.equal((await told(f.u.dev)).length, 0);
  assert.equal((await told(f.u.rival)).length, 0);
});

test("moving it back and forth does not repeat the notice the same day", async () => {
  const id = await shared("Back and forth");
  await quiet();
  await set(id, "status='done'");
  await set(id, "status='in_progress'");
  await set(id, "status='done'");
  await set(id, "title='Back and forth again'");
  assert.equal((await told(f.u.client)).length, 1);
});

test("sharing work that is already finished tells the client too", async () => {
  const id = await f.task(f.u.pm, f.web, "Done before sharing");
  await set(id, "status='done'");
  await quiet();
  assert.equal((await told(f.u.client)).length, 0);
  await set(id, "client_visible=true");
  assert.equal((await told(f.u.client)).length, 1);
});

test("work that is not shared stays silent", async () => {
  const id = await f.task(f.u.pm, f.web, "Internal chore");
  await quiet();
  await set(id, "status='done'");
  assert.equal((await told(f.u.client)).length, 0);
});

test("a client who switched these notices off gets none", async () => {
  await f.rows(f.u.client, "insert into notification_preferences (user_id, type, in_app, email) values ($1,'client_request_update',false,false) on conflict (user_id, type) do update set in_app=false", [f.u.client]);
  const id = await shared("Quiet please");
  await quiet();
  await set(id, "status='done'");
  assert.equal((await told(f.u.client)).length, 0);
});
