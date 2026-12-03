import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDemo, DEMO_USERS, demoEmail, type DemoUserKey } from "../scripts/demo-data";
import { as, createDb, createUser, insertRows } from "./helpers/db";

test("demo data satisfies every constraint and respects roles", async () => {
  const db = await createDb();
  const ids = {} as Record<DemoUserKey, string>;
  for (const user of DEMO_USERS) ids[user.key] = await createUser(db, demoEmail(user.key), user.name);
  const tables = buildDemo(ids);
  for (const { table, rows } of tables) await insertRows(db, table, rows);

  const size = (t: string) => tables.find((x) => x.table === t)!.rows.length;
  assert.deepEqual(
    [size("workspaces"), size("projects"), size("sprints"), size("tasks"), size("bugs"), size("meetings")],
    [2, 3, 3, 17, 10, 5]);
  assert.equal(size("milestones"), 2);

  // Keys referenced in the completed sprint snapshot match the generated ones.
  const keys = await db.query<{ key: string }>("select key from tasks order by key");
  assert.ok(keys.rows.some((r) => r.key === "MOB-1"));

  const clientView = await as(db, ids.client, "select title from bugs order by title");
  assert.equal(clientView.length, 3);
  assert.equal((await as(db, ids.client, "select * from tasks")).length, 0);
  assert.equal((await as(db, ids.client, "select * from meeting_notes")).length, 2);
  assert.ok((await as(db, ids.dev, "select * from notifications")).length > 0);
});
