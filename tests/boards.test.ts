/**
 * The boards only offer moves. These check, for each role, that what a board offers is what the
 * database accepts, that it offers nothing the database would refuse, and that another workspace
 * can move nothing at all.
 */
import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { assigneeTargets, bugTargets, meetingRequestTargets, milestoneTargets, projectTargets, requestTargets, requirementTargets, sprintTargets, taskTargets, testTargets } from "../src/lib/boards";
import { PROJECT_STATUSES, TASK_STATUSES } from "../src/lib/constants";
import { applyChanges } from "../src/lib/overlay";
import { canManageProject, canp, type Viewer } from "../src/lib/permissions";
import { mustAffect } from "../src/components/use-run";
import { createFixture, type Fixture } from "./helpers/fixture";

const PEOPLE = ["owner", "admin", "pm", "dev", "dev2", "qa", "client"] as const;
type Person = (typeof PEOPLE)[number];

let f: Fixture;
const viewers = {} as Record<Person, Viewer>;
const ids = {} as Record<"task" | "bug" | "request" | "sprint" | "case" | "requirement" | "milestone", string>;

/** Would the database let this person do it? Nothing is kept either way. */
async function would(who: string, sql: string, params: unknown[] = []) {
  let accepted = false;
  await f.db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [who]);
    await tx.exec("set local role authenticated");
    try {
      const result = await tx.query(sql, params);
      accepted = result.rows.length > 0;
    } catch {
      accepted = false;
    }
    await tx.rollback();
  });
  return accepted;
}
const record = async <T>(sql: string, params: unknown[] = []) => (await f.db.query<T>(sql, params)).rows[0];

before(async () => {
  f = await createFixture();
  for (const who of PEOPLE) {
    const { a } = await f.one(f.u[who], "select my_access($1) a", [f.ws]);
    viewers[who] = {
      userId: f.u[who], role: a.role, permissions: a.permissions, projectPermissions: a.projects,
      workspace: { archived_at: null } as Viewer["workspace"], projects: Object.keys(a.projects).map((id) => ({ id }) as Viewer["projects"][number]),
    };
  }
  ids.task = await f.task(f.u.pm, f.web, "Build it");
  await f.rows(f.u.pm, "update tasks set assignee_id=$2, status='todo' where id=$1", [ids.task, f.u.dev]);
  ids.bug = await f.bug(f.u.qa, f.web, "It breaks");
  ids.request = (await f.one(f.u.client, "select submit_client_request($1,'feature','Add invoices','Please add invoices.','high',$2) id", [f.web, "{}"])).id;
  ids.sprint = (await f.one(f.u.pm, "insert into sprints (project_id,name,start_date,end_date) values ($1,'S1','2031-01-01','2031-01-14') returning id", [f.web])).id;
  ids.case = (await f.one(f.u.qa, "insert into test_cases (project_id, title) values ($1,'Sign in works') returning id", [f.web])).id;
  ids.requirement = (await f.one(f.u.pm, "insert into requirements (project_id, title) values ($1,'Download invoices') returning id", [f.web])).id;
  ids.milestone = (await f.one(f.u.pm, "insert into milestones (project_id, name) values ($1,'Beta') returning id", [f.web])).id;
});

describe("what a board offers is what the database accepts", () => {
  test("tasks by status", async () => {
    const task = await record<Parameters<typeof taskTargets>[1]>("select * from tasks where id=$1", [ids.task]);
    for (const who of PEOPLE) {
      const offered = taskTargets(viewers[who], task, TASK_STATUSES);
      for (const to of offered) assert.ok(await would(f.u[who], "update tasks set status=$2 where id=$1 returning id", [ids.task, to]), `${who} → ${to}`);
    }
    assert.deepEqual(taskTargets(viewers.client, task, TASK_STATUSES), []);
    assert.ok(!(await would(f.u.client, "update tasks set status='done' where id=$1 returning id", [ids.task])));
    // A developer moves their own work, not a colleague's.
    assert.ok(taskTargets(viewers.dev, task, TASK_STATUSES).includes("in_progress"));
    assert.deepEqual(taskTargets(viewers.dev2, task, TASK_STATUSES), []);
    assert.ok(!(await would(f.u.dev2, "update tasks set status='done' where id=$1 returning id", [ids.task])));
  });

  test("tasks by person", async () => {
    const task = await record<Parameters<typeof assigneeTargets>[1]>("select * from tasks where id=$1", [ids.task]);
    const team = [f.u.dev, f.u.dev2, f.u.qa, f.u.pm];
    for (const who of PEOPLE) for (const to of assigneeTargets(viewers[who], task, team)) {
      assert.ok(await would(f.u[who], "update tasks set assignee_id=$2 where id=$1 returning id", [ids.task, to || null]), `${who} → ${to}`);
    }
    assert.ok(assigneeTargets(viewers.pm, task, team).includes(f.u.dev2));
    assert.deepEqual(assigneeTargets(viewers.client, task, team), []);
    assert.deepEqual(assigneeTargets(viewers.dev2, task, team), []);
  });

  test("bugs", async () => {
    const bug = await record<Parameters<typeof bugTargets>[1]>("select * from bugs where id=$1", [ids.bug]);
    for (const who of PEOPLE) for (const to of bugTargets(viewers[who], bug)) {
      const original = to === "duplicate" ? (await f.bug(f.u.qa, f.web, `Original for ${who}`)) : null;
      assert.ok(await would(f.u[who], "select transition_bug($1,$2,'Because',$3,$4)", [ids.bug, to, to === "assigned" ? f.u.dev : null, original]), `${who} → ${to}`);
    }
    assert.ok(bugTargets(viewers.pm, bug).includes("triaged"));
    assert.deepEqual(bugTargets(viewers.client, bug), []);
    assert.ok(!(await would(f.u.client, "select transition_bug($1,'triaged','x')", [ids.bug])));
  });

  test("client requests", async () => {
    const request = await record<Parameters<typeof requestTargets>[1]>("select * from client_requests where id=$1", [ids.request]);
    for (const who of PEOPLE) for (const to of requestTargets(viewers[who], request)) {
      assert.ok(await would(f.u[who], "select review_client_request($1,$2,'Because')", [ids.request, to]), `${who} → ${to}`);
    }
    assert.deepEqual(requestTargets(viewers.pm, request), ["under_review", "approved", "rejected"]);
    for (const who of ["client", "dev", "qa"] as const) {
      assert.deepEqual(requestTargets(viewers[who], request), [], who);
      assert.ok(!(await would(f.u[who], "select review_client_request($1,'approved','x')", [ids.request])), who);
    }
  });

  test("sprints, milestones and projects", async () => {
    for (const who of PEOPLE) {
      const manages = canManageProject(viewers[who], f.web);
      assert.equal(await would(f.u[who], "update sprints set status='active' where id=$1 returning id", [ids.sprint]), sprintTargets(manages, "planned").includes("active"), `${who} sprint`);
      const milestones = milestoneTargets(canp(viewers[who], f.web, "sprint.manage"), "open");
      assert.equal(await would(f.u[who], "update milestones set status='completed' where id=$1 returning id", [ids.milestone]), milestones.includes("completed"), `${who} milestone`);
      const project = projectTargets(viewers[who], { id: f.web, status: "active" });
      assert.equal(await would(f.u[who], "update projects set status='on_hold' where id=$1 returning id", [f.web]), project.includes("on_hold"), `${who} project`);
      assert.ok(project.every((s) => PROJECT_STATUSES.some((x) => x.value === s)));
    }
    assert.deepEqual(sprintTargets(true, "completed"), []);
    assert.deepEqual(sprintTargets(false, "active"), []);
  });

  test("test cases", async () => {
    for (const who of PEOPLE) {
      const execute = canp(viewers[who], f.web, "test.execute");
      assert.equal(await would(f.u[who], "select record_test_run($1,'failed','x')", [ids.case]).then(async (ok) => ok), testTargets(execute, null).includes("failed"), who);
    }
    assert.deepEqual(testTargets(true, "failed"), ["blocked", "passed"]);
    assert.deepEqual(testTargets(false, null), []);
  });

  test("requirements", async () => {
    for (const who of PEOPLE) {
      const offered = requirementTargets("draft", { manage: canp(viewers[who], f.web, "requirement.manage"), approve: canp(viewers[who], f.web, "requirement.approve") });
      for (const to of ["proposed", "approved", "rejected"]) {
        assert.equal(await would(f.u[who], "update requirements set status=$2 where id=$1 returning id", [ids.requirement, to]), offered.includes(to), `${who} → ${to}`);
      }
    }
  });

  test("meeting requests offer each side its own answers", () => {
    assert.deepEqual(meetingRequestTargets({ status: "pending" }, { reviews: true, mine: false }), ["scheduled", "alternative_proposed", "rejected"]);
    assert.deepEqual(meetingRequestTargets({ status: "alternative_proposed" }, { reviews: false, mine: true }), ["pending", "withdrawn"]);
    assert.deepEqual(meetingRequestTargets({ status: "pending" }, { reviews: false, mine: false }), []);
    assert.deepEqual(meetingRequestTargets({ status: "scheduled" }, { reviews: true, mine: true }), []);
  });
});

describe("another workspace", () => {
  test("can move nothing, whatever it sends", async () => {
    assert.equal((await f.one(f.u.rival, "select my_access($1) a", [f.ws])).a, null);
    for (const [sql, id] of [
      ["update tasks set status='done' where id=$1 returning id", ids.task],
      ["update tasks set sprint_id=null where id=$1 returning id", ids.task],
      ["select transition_bug($1,'triaged','x')", ids.bug],
      ["select review_client_request($1,'approved','x')", ids.request],
      ["update sprints set status='active' where id=$1 returning id", ids.sprint],
      ["select record_test_run($1,'passed','x')", ids.case],
      ["update requirements set status='approved' where id=$1 returning id", ids.requirement],
      ["update milestones set status='completed' where id=$1 returning id", ids.milestone],
      ["update projects set status='archived' where id=$1 returning id", f.web],
    ] as const) assert.ok(!(await would(f.u.rival, sql, [id])), sql);
  });
});

describe("a move that is refused", () => {
  test("is reported as a failure when no row changed", async () => {
    await assert.rejects(mustAffect(Promise.resolve({ data: [], error: null })), /permission/);
  });
  test("leaves the card where it was once the shown change is dropped", () => {
    const rows = [{ id: "a", status: "todo" }];
    const shown = applyChanges(rows, [{ table: "tasks", id: "a", patch: { status: "done" } }], "tasks");
    assert.equal(shown[0].status, "done");
    // The server's rows were never altered, so dropping the change puts the card back.
    assert.deepEqual(applyChanges(rows, [], "tasks"), [{ id: "a", status: "todo" }]);
  });
});
