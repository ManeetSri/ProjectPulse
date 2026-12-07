/** AI limits, delivery records and client collaboration, attempted as separate signed-in identities. */
import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { composeEmail, type EmailRecords } from "../src/lib/email/compose";
import { createUser } from "./helpers/db";
import { createFixture, type Fixture } from "./helpers/fixture";

let f: Fixture;
const server = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await f.db.query<T>(sql, params)).rows; // eslint-disable-line @typescript-eslint/no-explicit-any
before(async () => {
  f = await createFixture();
  f.u.clientB = await createUser(f.db, "clientB@test.dev");
  await f.join("clientB", f.ws, f.u.owner, "client", [f.secret]);
});

const reserve = async (user: string, ws: string | null = f.ws, project: string | null = null, caps: [number, number] = [100, 100]) =>
  (await server("select ai_reserve($1,$2,$3,'ask',$4,$5) r", [user, ws, project, ...caps]))[0].r;

describe("AI consent and limits", () => {
  test("AI is off until an owner or admin accepts the disclosure", async () => {
    assert.equal((await reserve(f.u.owner)).refused, "disabled");
    for (const who of [f.u.pm, f.u.dev, f.u.qa, f.u.client, f.u.rival]) await f.denied(f.rows(who, "select set_ai_settings($1,true,true)", [f.ws]));
    await assert.rejects(f.rows(f.u.admin, "select set_ai_settings($1,true,false)", [f.ws]), /disclosure/);
    await f.rows(f.u.admin, "select set_ai_settings($1,true,true,3,10)", [f.ws]);
    assert.ok((await reserve(f.u.dev)).id);
    assert.equal((await server("select count(*)::int n from audit_logs where action='ai.enabled' and workspace_id=$1", [f.ws]))[0].n, 1);
  });
  test("signed-in users cannot reserve, finish or write usage themselves", async () => {
    for (const sql of [`select ai_reserve('${f.u.dev}','${f.ws}',null,'ask',9999,9999)`, "select ai_finish(gen_random_uuid(),'ok','m',1,1,1)",
      "insert into ai_requests (feature) values ('ask')", "update ai_settings set enabled=true", "delete from ai_requests"]) {
      await assert.rejects(f.rows(f.u.owner, sql), /permission denied/, sql);
    }
  });
  test("only what the person may see can be named as context", async () => {
    assert.equal((await reserve(f.u.dev, f.ws, f.secret)).refused, "forbidden");
    assert.equal((await reserve(f.u.client, f.ws, f.secret)).refused, "forbidden");
    assert.equal((await reserve(f.u.rival, f.ws)).refused, "forbidden");
    assert.equal((await reserve(f.u.dev, f.ws, f.rivalProject)).refused, "forbidden");
    assert.equal((await reserve(f.u.dev, f.rivalWs)).refused, "forbidden");
  });
  test("daily limits hold per person and per workspace, and the lower of the two caps wins", async () => {
    await reserve(f.u.dev); await reserve(f.u.dev);
    assert.equal((await reserve(f.u.dev)).refused, "quota_user");
    assert.ok((await reserve(f.u.qa, f.ws, null, [1, 100])).id);
    assert.equal((await reserve(f.u.qa, f.ws, null, [1, 100])).refused, "quota_user");
    assert.equal((await reserve(f.u.pm, f.ws, null, [100, 4])).refused, "quota_workspace");
  });
  test("a call that never reached the provider does not count", async () => {
    await server("update ai_requests set status='not_configured' where user_id=$1", [f.u.dev]);
    assert.ok((await reserve(f.u.dev)).id);
  });
  test("usage is readable by its author and AI managers only, and holds no prompt", async () => {
    assert.ok(await f.count(f.u.admin, "ai_requests", "workspace_id=$1", [f.ws]) >= 3);
    assert.equal(await f.count(f.u.client, "ai_requests", "user_id<>$1", [f.u.client]), 0);
    assert.equal(await f.count(f.u.rival, "ai_requests", "workspace_id=$1", [f.ws]), 0);
    const columns = (await server("select column_name from information_schema.columns where table_name='ai_requests'")).map((r) => r.column_name);
    assert.ok(!columns.some((c) => /prompt|content|answer|response|body/.test(c)), columns.join());
  });
  test("applying is recorded only by whoever asked", async () => {
    const [{ id }] = await server("select id from ai_requests where user_id=$1 limit 1", [f.u.dev]);
    await server("update ai_requests set status='ok' where id=$1", [id]);
    await f.denied(f.rows(f.u.qa, "select record_ai_apply($1,'x')", [id]), /not yours/);
    await f.rows(f.u.dev, "select record_ai_apply($1,'3 tasks')", [id]);
    assert.equal((await server("select count(*)::int n from audit_logs where action='ai.applied'"))[0].n, 1);
  });
  test("only those who may create a workspace get help setting one up", async () => {
    assert.ok((await reserve(f.u.owner, null)).id);
    assert.equal((await reserve(f.u.dev, null)).refused, "forbidden");
  });
});

describe("requirements, tests and documents", () => {
  let req: string, tc: string;
  const requirement = (by: string, project = f.web, extra = "") => f.one(by, `insert into requirements (project_id, title${extra ? ", " + extra.split("=")[0] : ""}) values ($1,'Sign in'${extra ? ", " + extra.split("=")[1] : ""}) returning *`, [project]);

  test("managers write requirements; others read; clients only what is shared", async () => {
    req = (await requirement(f.u.pm)).id;
    for (const who of [f.u.dev, f.u.qa, f.u.client, f.u.rival]) await f.denied(requirement(who));
    await f.denied(requirement(f.u.pm, f.secret));
    for (const who of [f.u.dev, f.u.qa]) assert.equal(await f.count(who, "requirements", "id=$1", [req]), 1);
    assert.equal(await f.count(f.u.client, "requirements", "id=$1", [req]), 0);
    await f.rows(f.u.pm, "update requirements set client_visible=true where id=$1", [req]);
    assert.equal(await f.count(f.u.client, "requirements", "id=$1", [req]), 1);
    assert.equal(await f.count(f.u.clientB, "requirements", "id=$1", [req]), 0);
  });
  test("an approved requirement is not changed until it is reopened", async () => {
    await f.rows(f.u.pm, "update requirements set status='approved' where id=$1", [req]);
    await assert.rejects(f.rows(f.u.pm, "update requirements set title='Rewritten' where id=$1", [req]), /Reopen/);
    assert.equal((await f.rows(f.u.pm, "delete from requirements where id=$1 returning id", [req])).length, 0);
    await f.rows(f.u.pm, "update requirements set status='draft' where id=$1", [req]);
    await f.rows(f.u.pm, "update requirements set title='Rewritten' where id=$1", [req]);
  });
  test("workspace, numbering and author cannot be forged", async () => {
    const r = await f.one(f.u.pm, "insert into requirements (project_id, workspace_id, title, number, created_by) values ($1,$2,'Forged',99,$3) returning *", [f.web, f.rivalWs, f.u.owner]);
    assert.deepEqual([r.workspace_id, r.number, r.created_by], [f.ws, 2, f.u.pm]);
  });
  test("QA writes and runs tests; results only come from a run", async () => {
    tc = (await f.one(f.u.qa, "insert into test_cases (project_id, title, requirement_id, last_result) values ($1,'Wrong password',$2,'passed') returning *", [f.web, req])).id;
    assert.equal((await server("select last_result from test_cases where id=$1", [tc]))[0].last_result, null);
    await assert.rejects(f.rows(f.u.qa, "update test_cases set last_result='passed' where id=$1", [tc]), /running the test/);
    for (const who of [f.u.dev, f.u.client, f.u.rival]) {
      await f.denied(f.rows(who, "select record_test_run($1,'passed')", [tc]));
      await f.denied(f.rows(who, "insert into test_cases (project_id,title) values ($1,'Nope')", [f.web]));
    }
    await f.rows(f.u.qa, "select record_test_run($1,'failed','Accepts blank')", [tc]);
    assert.equal((await server("select last_result from test_cases where id=$1", [tc]))[0].last_result, "failed");
    await assert.rejects(f.rows(f.u.qa, "insert into test_runs (workspace_id,project_id,test_case_id,result) values ($1,$2,$3,'passed')", [f.ws, f.web, tc]), /permission denied/);
    assert.equal(await f.count(f.u.client, "test_cases"), 0);
  });
  test("documents stay internal until shared", async () => {
    const doc = (await f.one(f.u.pm, "insert into documents (project_id,title,body) values ($1,'Status','Internal numbers') returning id", [f.web])).id;
    assert.equal(await f.count(f.u.client, "documents", "id=$1", [doc]), 0);
    assert.equal(await f.count(f.u.dev, "documents", "id=$1", [doc]), 1);
    assert.equal((await f.rows(f.u.dev, "update documents set client_visible=true where id=$1 returning id", [doc])).length, 0);
    await f.rows(f.u.pm, "update documents set client_visible=true where id=$1", [doc]);
    assert.equal(await f.count(f.u.client, "documents", "id=$1", [doc]), 1);
    assert.equal(await f.count(f.u.rival, "documents", "id=$1", [doc]), 0);
  });
});

describe("sprint requests", () => {
  let id: string;
  const details = { sprint_name: "Launch hardening", objective: "Fix what blocks launch", start_date: "2031-05-01", end_date: "2031-05-14", items: "Sign in", justification: "Campaign", extra: "dropped" };
  const submit = (by: string, project = f.web, d: object = details) => f.one(by, "select submit_client_request($1,'sprint','Launch hardening','Please plan it','high',$2) id", [project, JSON.stringify(d)]);
  const create = (by: string) => f.one(by, "select create_sprint_from_request($1,'Hardening','Fix blockers','2031-05-01','2031-05-14') id", [id]);

  test("a client asks; incomplete requests and other projects are refused", async () => {
    await assert.rejects(submit(f.u.client, f.web, { ...details, end_date: "2031-04-01" }), /later end date/);
    await f.denied(submit(f.u.client, f.secret));
    await f.denied(submit(f.u.dev));
    id = (await submit(f.u.client)).id;
    const row = (await server("select * from client_requests where id=$1", [id]))[0];
    assert.deepEqual([row.number > 0, row.priority, row.status, row.details.sprint_name, "extra" in row.details], [true, "high", "pending", "Launch hardening", false]);
  });
  test("the client cannot create or activate a sprint, or approve their own request", async () => {
    await f.denied(f.rows(f.u.client, "insert into sprints (project_id,workspace_id,name,start_date,end_date,status) values ($1,$2,'Mine','2031-05-01','2031-05-14','active')", [f.web, f.ws]));
    await f.denied(f.rows(f.u.client, "select review_client_request($1,'approved','')", [id]));
    await f.denied(create(f.u.client));
  });
  test("approval comes first, then the manager plans it, once", async () => {
    await assert.rejects(create(f.u.pm), /Approve the request/);
    await f.rows(f.u.pm, "select review_client_request($1,'under_review','')", [id]);
    await f.rows(f.u.pm, "select review_client_request($1,'approved','Agreed')", [id]);
    await f.denied(create(f.u.dev));
    const sprint = (await create(f.u.pm)).id;
    assert.equal((await server("select status from sprints where id=$1", [sprint]))[0].status, "planned");
    assert.equal((await server("select sprint_id from client_requests where id=$1", [id]))[0].sprint_id, sprint);
    await assert.rejects(create(f.u.pm), /already has a sprint/);
    assert.equal((await server("select count(*)::int n from notifications where user_id=$1 and title like 'A sprint is planned%'", [f.u.client]))[0].n, 1);
  });
  test("history is kept and cannot be written", async () => {
    const history = await f.rows(f.u.client, "select to_status, note from client_request_history where request_id=$1 order by created_at, note", [id]);
    assert.deepEqual(history.map((h) => h.to_status), ["pending", "under_review", "approved", "approved"]);
    assert.equal(await f.count(f.u.clientB, "client_request_history", "request_id=$1", [id]), 0);
    await assert.rejects(f.rows(f.u.pm, "delete from client_request_history"), /permission denied/);
  });
  test("files on a request are seen by its author and reviewers", async () => {
    const file = await f.upload(f.u.client, "request", id, "mockup.txt");
    assert.equal(await f.canFetch(f.u.pm, file), true);
    for (const who of [f.u.dev, f.u.clientB, f.u.rival]) assert.equal(await f.canFetch(who, file), false);
    const internal = await f.upload(f.u.pm, "request", id, "estimate.txt");
    assert.equal(await f.canFetch(f.u.client, internal), false, "a reviewer's file is internal unless shared");
    await f.denied(f.upload(f.u.clientB, "request", id, "x.txt"));
  });
});

describe("shared work", () => {
  let task: string, hidden: string;
  const view = async (by: string, id = task) => (await f.one(by, "select shared_task($1) t", [id])).t;
  const review = (by: string, verdict: string, note = "") => f.rows(by, "select submit_work_review($1,$2,$3)", [task, verdict, note]);
  before(async () => {
    task = await f.task(f.u.pm, f.web, "Shared item");
    hidden = await f.task(f.u.pm, f.web, "Internal item");
    await f.rows(f.u.pm, "update tasks set client_visible=true, description='internal: uses the old key' where id=$1", [task]);
  });
  test("a client sees a shared task and nothing internal on it", async () => {
    await f.rows(f.u.dev, "insert into task_comments (task_id,body,author_id) values ($1,'hacky workaround',auth.uid())", [task]);
    const seen = await view(f.u.client);
    assert.equal(seen.title, "Shared item");
    assert.ok(!JSON.stringify(seen).match(/hacky|old key|description/));
    assert.equal(await view(f.u.client, hidden), null);
    assert.equal(await view(f.u.clientB), null);
    assert.equal(await f.count(f.u.client, "tasks"), 0);
    assert.equal(await f.count(f.u.client, "task_comments"), 0);
  });
  test("discussion goes both ways; only managers can share with the client", async () => {
    await f.rows(f.u.client, "select comment_shared_task($1,'When is this due?')", [task]);
    await f.rows(f.u.pm, "select comment_shared_task($1,'Friday.')", [task]);
    await f.denied(f.rows(f.u.dev, "select comment_shared_task($1,'psst')", [task]));
    await assert.rejects(f.rows(f.u.dev, "insert into task_comments (task_id,body,author_id,client_visible) values ($1,'leak',auth.uid(),true)", [task]), /Only a project manager/);
    await f.denied(f.rows(f.u.client, "select comment_shared_task($1,'x')", [hidden]));
    await f.denied(f.rows(f.u.clientB, "select comment_shared_task($1,'x')", [task]));
    assert.deepEqual((await view(f.u.client)).comments.map((c: { body: string }) => c.body), ["When is this due?", "Friday."]);
    const told = await server("select type from notifications where user_id=$1 and link=$2 and title like 'Client comment%'", [f.u.pm, `/w/${f.ws}/tasks/${task}`]);
    assert.deepEqual(told.map((r) => r.type), ["client_feedback"]);
  });
  test("finished work can be accepted or sent back, which moves nothing", async () => {
    await assert.rejects(review(f.u.client, "accepted"), /finished work/);
    await server("update tasks set status='done' where id=$1", [task]);
    await assert.rejects(review(f.u.client, "changes_requested"), /what should change/);
    await review(f.u.client, "changes_requested", "Button is hidden on phones");
    for (const who of [f.u.dev, f.u.qa, f.u.clientB]) await f.denied(review(who, "accepted"));
    assert.equal((await server("select status from tasks where id=$1", [task]))[0].status, "done");
    assert.equal(await f.count(f.u.dev, "work_reviews", "task_id=$1", [task]), 1);
    assert.equal(await f.count(f.u.clientB, "work_reviews"), 0);
  });
  test("clients on the same project each see their own reviews in the shared task", async () => {
    await f.rows(f.u.owner, "select update_project_clients($1,$2,$3)", [f.web, [f.u.clientB], []]);
    try {
      await review(f.u.clientB, "accepted");
      assert.deepEqual((await view(f.u.client)).reviews.map((r: { verdict: string }) => r.verdict), ["changes_requested"]);
      assert.deepEqual((await view(f.u.clientB)).reviews.map((r: { verdict: string }) => r.verdict), ["accepted"]);
      assert.equal((await view(f.u.pm)).reviews.length, 2);
    } finally {
      await f.rows(f.u.owner, "select update_project_clients($1,$2,$3)", [f.web, [], [f.u.clientB]]);
    }
  });
});

describe("questions on a bug report", () => {
  test("QA asks, the client sees the question and their answer closes it", async () => {
    const bug = (await f.one(f.u.client, "insert into bugs (project_id,title,awaiting_reporter) values ($1,'Blank page',true) returning *", [f.web])).id;
    assert.equal((await server("select awaiting_reporter from bugs where id=$1", [bug]))[0].awaiting_reporter, false);
    await f.denied(f.rows(f.u.client, "select request_bug_info($1,'?')", [bug]));
    await f.rows(f.u.qa, "select request_bug_info($1,'Which browser?')", [bug]);
    assert.deepEqual((await server("select type from notifications where user_id=$1 and link=$2", [f.u.client, `/w/${f.ws}/bugs/${bug}`])).map((r) => r.type), ["bug_info_requested"]);
    assert.equal((await server("select awaiting_reporter from bugs where id=$1", [bug]))[0].awaiting_reporter, true);
    await assert.rejects(f.rows(f.u.qa, "update bugs set awaiting_reporter=false where id=$1", [bug]), /Ask for more information/);
    assert.equal(await f.count(f.u.client, "bug_comments", "bug_id=$1 and body='Which browser?'", [bug]), 1);
    await f.rows(f.u.client, "insert into bug_comments (bug_id,body,author_id) values ($1,'Safari',auth.uid())", [bug]);
    assert.equal((await server("select awaiting_reporter from bugs where id=$1", [bug]))[0].awaiting_reporter, false);
    assert.equal((await server("select count(*)::int n from notifications where user_id=$1 and title like 'Your question on%'", [f.u.qa]))[0].n, 1);
  });
});

describe("what a client may say about a report, and how it travels by email", () => {
  test("a client states how urgent a report is without setting the team's priority", async () => {
    const { id } = await f.one(f.u.client, "insert into bugs (project_id, title, priority, reporter_priority) values ($1,'Urgent for us','high','high') returning id", [f.web]);
    assert.deepEqual(await f.one(f.u.pm, "select priority, reporter_priority from bugs where id=$1", [id]), { priority: "medium", reporter_priority: "high" });
    await assert.rejects(f.rows(f.u.pm, "update bugs set reporter_priority='low' where id=$1", [id]), /cannot be changed|own priority/);
    await f.rows(f.u.pm, "update bugs set priority='high' where id=$1", [id]);
  });
  test("client feedback and questions compose into email only while the record exists", () => {
    const base: EmailRecords = { baseUrl: "https://app.test", recipient: { email: "pm@test.dev", full_name: "Priya", timezone: "UTC" }, workspace: { id: f.ws, name: "Acme", deleted_at: null }, member: true, wanted: true };
    const row = (kind: string, area: string) => ({ id: "1", kind, user_id: f.u.pm, workspace_id: f.ws, created_at: new Date().toISOString(), data: { title: "Client accepted WEB-1", body: "Thanks", link: `/w/${f.ws}/${area}/${f.web}` } });
    const task = { key: "WEB-1", title: "Export", priority: "medium", status: "done", due_date: null, project: "Web", deleted_at: null };
    const sent = composeEmail(row("client_feedback", "tasks"), { ...base, task });
    assert.ok("mail" in sent && sent.mail.subject.includes("Client accepted") && sent.mail.text.includes("Export"));
    const question = composeEmail(row("bug_info_requested", "bugs"), { ...base, bug: { key: "WEB-BUG-1", title: "Blank", severity: "major", priority: "high", status: "reported", project: "Web", deleted_at: null } });
    assert.ok("mail" in question && question.mail.html.includes("Answer in ProjectPulse"));
    assert.ok("skip" in composeEmail(row("client_feedback", "tasks"), { ...base, task: { ...task, deleted_at: new Date().toISOString() } }));
  });
});
