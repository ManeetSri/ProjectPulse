import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { EMAIL_DEFAULTS } from "../src/lib/constants";
import { runQueue } from "../src/lib/email/queue";
import { createFixture, type Fixture } from "./helpers/fixture";
import { pgClient } from "./helpers/supabase";

let f: Fixture;
before(async () => { f = await createFixture(); });

/** What the server's secret-key client sees. */
const server = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await f.db.query<T>(sql, params)).rows;
const queued = async (kind: string, user: string) => Number((await server<{ n: string }>("select count(*) n from email_outbox where kind=$1 and user_id=$2", [kind, user]))[0].n);
const assign = async (title: string, to: string) => {
  const id = await f.task(f.u.owner, f.web, title);
  await f.rows(f.u.owner, "update tasks set assignee_id=$2 where id=$1", [id, to]);
  return id;
};

describe("email outbox", () => {
  test("a confirmed account is welcomed once", async () => {
    assert.equal(await queued("welcome", f.u.dev), 1);
    const [{ id }] = await server<{ id: string }>("insert into auth.users (email, confirmation_sent_at) values ('late@test.dev', now()) returning id");
    assert.equal(await queued("welcome", id), 0);
    await server("update auth.users set email_confirmed_at = now() where id=$1", [id]);
    await server("update auth.users set email_confirmed_at = now() where id=$1", [id]);
    assert.equal(await queued("welcome", id), 1);
  });

  test("notifications are queued according to the preference and its default", async () => {
    await assign("First", f.u.dev);
    assert.equal(await queued("task_assigned", f.u.dev), 1);
    await f.rows(f.u.dev, "insert into notification_preferences (user_id, type, email) values ($1,'task_assigned',false)", [f.u.dev]);
    await assign("Second", f.u.dev);
    assert.equal(await queued("task_assigned", f.u.dev), 1);
    const quiet = await assign("Third", f.u.dev2);
    await f.rows(f.u.owner, "update tasks set priority='critical' where id=$1", [quiet]);
    assert.equal(await queued("task_updated", f.u.dev2), 0);
    await f.rows(f.u.dev2, "insert into notification_preferences (user_id, type, email) values ($1,'task_updated',true)", [f.u.dev2]);
    await f.rows(f.u.owner, "update tasks set priority='low' where id=$1", [quiet]);
    await f.rows(f.u.owner, "update tasks set priority='high' where id=$1", [quiet]);
    assert.equal(await queued("task_updated", f.u.dev2), 1, "one message a day about the same record");
  });

  test("the database and the interface agree on the defaults", async () => {
    for (const [type, wanted] of Object.entries(EMAIL_DEFAULTS)) {
      assert.equal((await server<{ v: boolean }>("select app.email_default($1) v", [type]))[0].v, wanted, type);
    }
  });

  test("being added to a project notifies the person, not the one who added them", async () => {
    const before = await queued("project_assigned", f.u.dev);
    await f.rows(f.u.owner, "insert into project_members (project_id, workspace_id, user_id) values ($1,$2,$3)", [f.secret, f.ws, f.u.dev]);
    assert.equal(await queued("project_assigned", f.u.dev), before + 1);
    assert.equal(await queued("project_assigned", f.u.owner), 0);
  });

  test("removal by someone else is announced; leaving is not", async () => {
    await f.rows(f.u.owner, "select remove_member($1,$2)", [f.ws, f.u.qa]);
    assert.equal(await queued("member_removed", f.u.qa), 1);
    await f.rows(f.u.pm, "select remove_member($1,$2)", [f.ws, f.u.pm]);
    assert.equal(await queued("member_removed", f.u.pm), 0);
  });

  test("signed-in users cannot read, claim or forge mail", async () => {
    for (const sql of ["select * from email_outbox", "select * from email_suppressions", "select * from claim_emails(10)", "select record_email_event('a','b','delivered')", "select run_reminders()", "insert into email_outbox (kind, dedupe_key) values ('welcome','x')"]) {
      await assert.rejects(f.rows(f.u.owner, sql), /permission denied/, sql);
      await assert.rejects(f.rows(null, sql), /permission denied/, sql);
    }
  });

  test("rows are claimed once, invitations never, and stale rows are dropped", async () => {
    await server("insert into email_outbox (kind, dedupe_key, status) values ('invitation','invitation:x','queued')");
    await server("insert into email_outbox (kind, user_id, dedupe_key, created_at) values ('welcome',$1,'old',now() - interval '3 days')", [f.u.dev]);
    const first = await server<{ kind: string; status: string; dedupe_key: string }>("select * from claim_emails(100)");
    assert.ok(first.length > 0);
    assert.ok(first.every((r) => r.status === "sending" && r.kind !== "invitation" && r.dedupe_key !== "old"));
    assert.equal((await server("select * from claim_emails(100)")).length, 0);
    assert.equal((await server<{ status: string }>("select status from email_outbox where dedupe_key='old'"))[0].status, "skipped");
    await server("update email_outbox set updated_at = now() - interval '1 hour' where status='sending'");
    assert.equal((await server("select * from claim_emails(100)")).length, 0, "an interrupted send is never repeated on its own");
    const stuck = await server<{ status: string }>("select status from email_outbox where error like 'Sending was interrupted%'");
    assert.equal(stuck.length, first.length);
    assert.ok(stuck.every((r) => r.status === "failed"));
  });

  test("delivery events apply once, only move forward, and suppress bad addresses", async () => {
    const { r } = await f.one(f.u.owner, "select create_invitation($1,'new@test.dev','developer','{}') r", [f.ws]);
    await server("insert into email_outbox (kind, invitation_id, workspace_id, to_email, dedupe_key, status, provider_id) values ('invitation',$1,$2,'New@test.dev','invitation:y','accepted','msg-1')", [r.id, f.ws]);
    const event = async (id: string, status: string, suppress = false, provider = "msg-1") =>
      (await server<{ v: string }>("select record_email_event($1,$2,$3,$4) v", [id, provider, status, suppress]))[0].v;
    const invitation = async () => (await server<{ email_status: string }>("select email_status from workspace_invitations where id=$1", [r.id]))[0].email_status;
    assert.equal(await event("e0", "delivered", false, "someone-else"), "unknown");
    assert.equal(await event("e1", "delivered"), "applied");
    assert.equal(await invitation(), "delivered");
    assert.equal(await event("e1", "delivered"), "duplicate");
    assert.equal(await event("e2", "delayed"), "stale");
    assert.equal(await invitation(), "delivered");
    assert.equal(await event("e3", "bounced", true), "applied");
    assert.equal(await invitation(), "bounced");
    assert.equal((await server("select * from email_suppressions where email='new@test.dev'")).length, 1);
    await assert.rejects(server("select record_email_event('e4','msg-1','opened')"), /Unknown delivery status/);
  });

  test("a failure while queuing never blocks the change itself", async () => {
    await server("alter table email_outbox add constraint force_failure check (kind <> 'task_assigned') not valid");
    const id = await assign("Still saved", f.u.dev2);
    assert.equal((await server<{ assignee_id: string }>("select assignee_id from tasks where id=$1", [id]))[0].assignee_id, f.u.dev2);
    await server("alter table email_outbox drop constraint force_failure");
  });
});

describe("a reply to a client on shared work", () => {
  test("is emailed to them, unless the work is no longer shared", async () => {
    process.env.APP_BASE_URL = "https://pp.netlify.app";
    await server("update email_outbox set status='skipped' where status in ('queued','sending')");
    const reply = async (title: string, text: string) => {
      const id = await f.task(f.u.owner, f.web, title);
      await f.rows(f.u.owner, "update tasks set client_visible=true where id=$1", [id]);
      await f.rows(f.u.owner, "select comment_shared_task($1,$2)", [id, text]);
      return id;
    };
    const kept = await reply("Shared page", "It is ready to look at");
    const hidden = await reply("Withdrawn page", "Please check this");
    await f.rows(f.u.owner, "update tasks set client_visible=false where id=$1", [hidden]);
    const sent: { to: string; subject: string; text: string }[] = [];
    await runQueue(pgClient(f.db, null), async (_kind, _key, to, mail) => { sent.push({ to, subject: mail.subject, text: mail.text }); return { ok: true, id: "x", attempts: 1 }; });
    delete process.env.APP_BASE_URL;
    const replies = sent.filter((m) => m.to === "client@test.dev" && m.subject.startsWith("Reply on"));
    assert.equal(replies.length, 1);
    assert.match(replies[0].subject, /Shared page/);
    assert.match(replies[0].text, /It is ready to look at/);
    assert.match(replies[0].text, new RegExp(`/w/${f.ws}/shared/${kept}`));
    assert.equal((await server("select 1 from email_outbox where data->>'link' like '%' || $1 and status='skipped' and error like 'The shared work%'", [hidden])).length, 1);
  });
});
