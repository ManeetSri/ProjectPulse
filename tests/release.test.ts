/** Gaps found by the pre-release security review, each attempted as the person who could use it. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { before, describe, test } from "node:test";
import { safeNext } from "../src/lib/theme";
import { createFixture, type Fixture } from "./helpers/fixture";

let f: Fixture;
before(async () => {
  f = await createFixture();
  await f.db.query("insert into google_connection (account_email, refresh_token) values ('central@gmail.com', 'sealed')");
});

describe("files and clients", () => {
  test("naming a client on a private file needs permission to share with clients", async () => {
    const file = await f.upload(f.u.dev, "project", f.web, "notes.txt");
    await assert.rejects(f.rows(f.u.dev, "select set_attachment_visibility($1,'private',$2)", [file.id, [f.u.client]]), /share files with clients/);
    assert.equal(await f.canFetch(f.u.client, file), false);
    // Colleagues can still be named, and someone who manages files can still choose a client.
    await f.rows(f.u.dev, "select set_attachment_visibility($1,'private',$2)", [file.id, [f.u.qa]]);
    assert.equal(await f.canFetch(f.u.qa, file), true);
    const managed = await f.upload(f.u.pm, "project", f.web, "plan.txt");
    await f.rows(f.u.pm, "select set_attachment_visibility($1,'private',$2)", [managed.id, [f.u.client]]);
    assert.equal(await f.canFetch(f.u.client, managed), true);
  });
});

describe("outside guests", () => {
  const schedule = (by: string, guests: string[], meeting: string | null = null) =>
    f.one(by, "select schedule_meeting($1,'this',$2,$3,$4,$5,null) id",
      [meeting, f.ws, JSON.stringify({ title: "Review", date: "2031-03-03", start_time: "10:00", duration_minutes: 30, timezone: "UTC", project_id: f.web }), [], guests]);
  const addresses = (from: number, count: number) => Array.from({ length: count }, (_, i) => `guest${from + i}@gmail.com`);

  test("a client reaches at most 20 different addresses a day, edits included", async () => {
    const { id } = await schedule(f.u.client, addresses(0, 15));
    await schedule(f.u.client, addresses(0, 15), id);
    await schedule(f.u.client, addresses(0, 20), id);
    await assert.rejects(schedule(f.u.client, addresses(20, 5), id), /20 outside guests a day/);
    await assert.rejects(schedule(f.u.client, addresses(40, 1)), /20 outside guests a day/);
    // The same people can be invited again, and the refused edit changed nothing.
    await schedule(f.u.client, addresses(0, 3));
    assert.equal(await f.count(f.u.client, "meeting_guests", "meeting_id=$1", [id]), 20);
    await assert.rejects(f.rows(f.u.client, "delete from guest_invitation_log"), /permission/i);
    await f.db.query("update guest_invitation_log set created_at = now() - interval '25 hours'");
    await schedule(f.u.client, addresses(60, 5));
  });
  test("the team is not limited by it", async () => {
    const { id } = await schedule(f.u.pm, addresses(100, 20));
    await schedule(f.u.pm, addresses(200, 20), id);
  });
});

describe("notices after access is lost", () => {
  test("a reporter removed from the project is not told a task's new title", async () => {
    const task = await f.task(f.u.dev2, f.web, "Original title");
    await f.db.query("delete from project_members where project_id=$1 and user_id=$2", [f.web, f.u.dev2]);
    await f.rows(f.u.pm, "update tasks set title='Confidential new title', status='in_progress' where id=$1", [task]);
    const { n } = (await f.db.query<{ n: number }>("select count(*)::int n from notifications where user_id=$1 and body like 'Confidential%'", [f.u.dev2])).rows[0];
    assert.equal(n, 0);
  });
});

describe("test cases and bugs", () => {
  test("cannot be re-linked to another project's bug", async () => {
    const own = await f.bug(f.u.qa, f.web, "Ours");
    const foreign = await f.bug(f.u.rival, f.rivalProject, "Theirs");
    const { id } = await f.one(f.u.qa, "insert into test_cases (project_id, title) values ($1,'Check totals') returning id", [f.web]);
    await f.rows(f.u.qa, "update test_cases set bug_id=$2 where id=$1", [id, own]);
    await assert.rejects(f.rows(f.u.qa, "update test_cases set bug_id=$2 where id=$1", [id, foreign]), /another project/);
  });
});

describe("addresses after sign-in", () => {
  test("cannot be turned into another site with control characters", () => {
    for (const bad of ["/\t/evil.example", "/\n/evil.example", "/\r/evil.example", "/\u0000/evil.example", "/ok\\..\\x"]) assert.equal(safeNext(bad), "/", JSON.stringify(bad));
    // What the callback route does with an accepted value stays on this site.
    for (const value of ["/w/abc?tab=1#top", "/%09/evil.example", "/ /evil.example", "/..//evil.example"]) {
      assert.equal(new URL(safeNext(value), "https://app.example/auth/callback").origin, "https://app.example", value);
    }
  });
  test("the callback route still goes through that check", () => {
    assert.match(readFileSync(join(import.meta.dirname, "../src/app/auth/callback/route.ts"), "utf8"), /safeNext\(params\.get\("next"\)\)/);
  });
});
