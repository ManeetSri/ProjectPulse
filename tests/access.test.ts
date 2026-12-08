/**
 * Regressions for the audit of 4 December 2026 and the rules that came with it, attempted
 * directly against the real migrations as separate signed-in identities.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { before, describe, test } from "node:test";
import { destinations, settingsNav, visibleNav } from "../src/components/shell/nav";
import { PERMISSIONS, canVisit } from "../src/lib/permissions";
import type { Project, Role, Workspace } from "../src/lib/types";
import { allowWorkspaces, createUser } from "./helpers/db";
import { createFixture, type Fixture } from "./helpers/fixture";

let f: Fixture;
before(async () => {
  f = await createFixture();
  // A second project manager, developer and client who are on "secret" only.
  for (const [key, role] of [["pmB", "project_manager"], ["devB", "developer"], ["clientB", "client"]]) {
    f.u[key] = await createUser(f.db, `${key}@test.dev`);
    await f.join(key, f.ws, f.u.owner, role, [f.secret]);
  }
});

const server = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await f.db.query<T>(sql, params)).rows;
const n = async (sql: string, params: unknown[] = []) => Number((await server<{ n: string }>(sql, params))[0].n);
const invite = async (by: string, email: string, role: string, projects: string[] = []) =>
  (await f.one(by, "select create_invitation($1,$2,$3,$4) r", [f.ws, email, role, projects])).r as { id: string; token: string };
const newcomer = async (key: string, role: string, projects: string[] = []) => {
  f.u[key] = await createUser(f.db, `${key}@test.dev`);
  const { token } = await invite(f.u.owner, `${key}@test.dev`, role, projects);
  await f.rows(f.u[key], "select accept_invitation($1)", [token]);
  return f.u[key];
};

describe("one permission list", () => {
  test("the interface knows exactly the permissions the database has", async () => {
    const keys = (await server<{ key: string }>("select key from permissions")).map((r) => r.key);
    assert.deepEqual(keys.sort(), [...PERMISSIONS].sort());
  });
});

describe("menus and pages, from the permissions the database actually returns", () => {
  const viewerFor = async (user: string) => {
    const access = (await f.one(user, "select my_access($1) a", [f.ws])).a as { role: Role; permissions: string[]; projects: Record<string, string[]> };
    const projects = Object.keys(access.projects).map((id) => ({ id })) as Project[];
    return { userId: user, role: access.role, workspace: { id: f.ws, archived_at: null } as Workspace, projects, permissions: access.permissions, projectPermissions: access.projects };
  };
  /** Pages a role may open, whether or not the menu names them one by one. */
  const SECTIONS = ["activity", "assistant", "audit", "backlog", "board", "bugs", "calendar", "export", "invitations", "meetings", "my-work", "overview", "projects", "reports", "requests", "roles", "settings", "sprints", "tasks", "team", "trash"] as const;
  const opens = async (user: string) => { const viewer = await viewerFor(user); return SECTIONS.filter((s) => canVisit(viewer, s)).sort(); };
  const common = ["assistant", "bugs", "calendar", "meetings", "overview", "projects", "settings"];
  const team = ["activity", "backlog", "board", "my-work", "reports", "sprints", "tasks"];
  const everything = [...common, ...team, "audit", "export", "invitations", "requests", "roles", "team", "trash"].sort();

  test("each role may open exactly its sections", async () => {
    assert.deepEqual(await opens(f.u.owner), everything);
    assert.deepEqual(await opens(f.u.admin), everything);
    assert.deepEqual(await opens(f.u.pm), [...common, ...team, "requests", "team"].sort());
    assert.deepEqual(await opens(f.u.dev), [...common, ...team].sort());
    assert.deepEqual(await opens(f.u.qa), [...common, ...team].sort());
    assert.deepEqual(await opens(f.u.client), [...common, "requests"].sort());
  });

  const menu = async (user: string) => {
    const viewer = await viewerFor(user);
    return visibleNav(viewer).map((i) => `${i.label}: ${i.tabs.map((t) => t.path).join(" ")}`);
  };
  const settings = async (user: string) => settingsNav(await viewerFor(user)).tabs.map((t) => t.path);

  test("each role is offered a short menu with only what it may open", async () => {
    const work = "Work: tasks bugs sprints", reports = "Reports: reports activity";
    const full = ["Home: overview", work, "Projects: projects", "Meetings: meetings", "Requests: requests", "People: team invitations roles", reports];
    assert.deepEqual(await menu(f.u.owner), full);
    assert.deepEqual(await menu(f.u.admin), full);
    assert.deepEqual(await menu(f.u.pm), ["Home: overview", work, "Projects: projects", "Meetings: meetings", "Requests: requests", "People: team", reports]);
    for (const user of [f.u.dev, f.u.qa]) assert.deepEqual(await menu(user), ["Home: overview", work, "Projects: projects", "Meetings: meetings", reports]);
    assert.deepEqual(await menu(f.u.client), ["Home: overview", "Projects: projects", "Requests: requests", "Problems: bugs", "Meetings: meetings"]);
    assert.deepEqual(await settings(f.u.owner), ["settings", "export", "audit", "trash"]);
    for (const user of [f.u.pm, f.u.dev, f.u.qa, f.u.client]) assert.deepEqual(await settings(user), ["settings"]);
  });

  test("search reaches everything a role may open, and nothing else, by old names too", async () => {
    for (const user of [f.u.owner, f.u.pm, f.u.dev, f.u.client]) {
      const viewer = await viewerFor(user);
      const found = destinations(viewer).map((d) => d.section).filter((s) => s !== "notifications").sort();
      // My work became part of Home, which is found by that name.
      assert.deepEqual(found, (await opens(user)).filter((s) => s !== "my-work"));
    }
    const names = destinations(await viewerFor(f.u.owner)).map((d) => `${d.label} ${d.words}`.toLowerCase()).join("|");
    for (const old of ["dashboard", "my work", "backlog", "audit logs", "calendar", "board"]) assert.ok(names.includes(old), old);
  });

  test("every restricted page applies the same rule itself", () => {
    for (const section of ["activity", "assistant", "audit", "backlog", "board", "export", "invitations", "my-work", "reports", "requests", "roles", "sprints", "tasks", "team", "trash"]) {
      const page = readFileSync(`src/app/w/[workspaceId]/${section}/page.tsx`, "utf8");
      assert.ok(page.includes(`!canVisit(ctx, "${section}")) return <AccessDenied`), section);
    }
  });
});

describe("audit findings stay closed", () => {
  test("an action item cannot be pointed at another tenant's project", async () => {
    const meeting = (await f.one(f.u.rival, "select save_meeting(null,$1,$2,'{}') id",
      [f.rivalWs, JSON.stringify({ title: "Mine", starts_at: "2031-02-01T10:00:00Z", ends_at: "2031-02-01T11:00:00Z" })])).id;
    const item = (await f.one(f.u.rival, "insert into action_items (meeting_id,title) values ($1,'Injected') returning id", [meeting])).id;
    await f.rows(f.u.rival, "update action_items set project_id=$1 where id=$2", [f.web, item]);
    await f.rows(f.u.rival, "update action_items set status='done' where id=$1", [item]);
    assert.equal((await server<{ project_id: string | null }>("select project_id from action_items where id=$1", [item]))[0].project_id, null);
    assert.equal(await n("select count(*) n from activity_logs where project_id=$1 and workspace_id=$2", [f.web, f.rivalWs]), 0);
  });

  test("another workspace's project cannot be written into the audit log", async () => {
    await f.denied(f.rows(f.u.rival, "select record_audit_export($1,$2,'{}')", [f.rivalWs, f.web]));
    await f.denied(f.rows(f.u.dev, "select record_audit_export($1,$2,'{}')", [f.ws, f.web]));
  });

  test("invitations end with their sender's authority, and stay revoked", async () => {
    const admin2 = await newcomer("admin2", "admin");
    const open = await invite(admin2, "backdoor@test.dev", "admin");
    await f.rows(f.u.owner, "select remove_member($1,$2)", [f.ws, admin2]);
    const backdoor = await createUser(f.db, "backdoor@test.dev");
    await assert.rejects(f.rows(backdoor, "select accept_invitation($1)", [open.token]), /revoked|no longer valid/i);
    const other = await invite(f.u.owner, "gone@test.dev", "developer");
    await f.rows(f.u.owner, "update workspace_invitations set revoked_at=now() where id=$1", [other.id]);
    await assert.rejects(f.rows(f.u.admin, "update workspace_invitations set revoked_at=null where id=$1", [other.id]), /cannot be reopened/);
  });

  test("an invitation from someone who lost the right to invite is refused", async () => {
    const admin3 = await newcomer("admin3", "admin");
    const open = await invite(admin3, "later@test.dev", "developer");
    await f.rows(f.u.owner, "update workspace_members set role='developer' where workspace_id=$1 and user_id=$2", [f.ws, admin3]);
    const later = await createUser(f.db, "later@test.dev");
    await assert.rejects(f.rows(later, "select accept_invitation($1)", [open.token]), /no longer valid/);
  });

  test("ownership cannot be written as a role by anyone", async () => {
    for (const [by, target] of [[f.u.owner, f.u.dev], [f.u.owner, f.u.client], [f.u.admin, f.u.admin], [f.u.dev, f.u.dev]]) {
      const changed = await f.rows(by, "update workspace_members set role='owner' where workspace_id=$1 and user_id=$2 returning user_id", [f.ws, target])
        .then((r) => r.length, () => 0);
      assert.equal(changed, 0);
    }
    assert.equal(await n("select count(*) n from workspace_members where workspace_id=$1 and role='owner'", [f.ws]), 1);
    await assert.rejects(f.rows(f.u.owner, "select transfer_ownership($1,$2)", [f.ws, f.u.client]), /team member/);
  });

  test("a meeting organiser loses control with their project access", async () => {
    const m = await f.meeting(f.u.pm, [f.u.dev]);
    await f.rows(f.u.owner, "delete from project_members where project_id=$1 and user_id=$2", [f.web, f.u.pm]);
    await f.denied(f.rows(f.u.pm, "select soft_delete('meeting',$1)", [m]));
    await f.rows(f.u.owner, "insert into project_members (project_id,workspace_id,user_id) values ($1,$2,$3)", [f.web, f.ws, f.u.pm]);
  });

  test("an export is downloaded by its author or an owner", async () => {
    const make = async (by: string) => {
      const id = (await f.one(by, "select create_export($1,'json','{}') id", [f.ws])).id;
      await server("update export_jobs set status='ready', file_path=$2, expires_at=now()+interval '1 hour' where id=$1", [id, `${f.ws}/${id}/export.json`]);
      return id;
    };
    const mine = await make(f.u.owner), theirs = await make(f.u.admin);
    await f.denied(f.rows(f.u.admin, "select authorize_export_download($1)", [mine]));
    await f.rows(f.u.owner, "select authorize_export_download($1)", [theirs]);
    await f.rows(f.u.admin, "select authorize_export_download($1)", [theirs]);
  });

  test("removed members stop seeing the workspace's notifications", async () => {
    const leaver = await newcomer("leaver", "developer", [f.web]);
    const t = await f.task(f.u.owner);
    await f.rows(f.u.owner, "update tasks set assignee_id=$2 where id=$1", [t, leaver]);
    assert.ok(await f.count(leaver, "notifications", "workspace_id=$1", [f.ws]) > 0, "sees them while a member");
    await f.rows(f.u.owner, "select remove_member($1,$2)", [f.ws, leaver]);
    assert.equal(await f.count(leaver, "notifications", "workspace_id=$1", [f.ws]), 0);
  });
});

describe("creating workspaces", () => {
  test("only administrators and granted accounts may", async () => {
    for (const who of [f.u.pm, f.u.dev, f.u.qa, f.u.client, f.u.nobody]) {
      assert.equal((await f.one(who, "select can_create_workspace() ok")).ok, false);
      await assert.rejects(f.rows(who, "select create_workspace('Sneaky')"), /Only workspace administrators/);
    }
    for (const who of [f.u.owner, f.u.admin]) assert.equal((await f.one(who, "select can_create_workspace() ok")).ok, true);
  });
  test("the grant is the operator's alone", async () => {
    for (const sql of ["select grant_workspace_creator('nobody@test.dev')", "insert into workspace_creators (user_id) values (auth.uid())", "select * from workspace_creators"]) {
      await assert.rejects(f.rows(f.u.nobody, sql), /permission denied/, sql);
      await assert.rejects(f.rows(null, sql), /permission denied/, sql);
    }
    const first = await createUser(f.db, "first@test.dev");
    assert.equal((await server<{ ok: boolean }>("select grant_workspace_creator(' FIRST@test.dev ') ok"))[0].ok, true);
    await f.rows(first, "select create_workspace('First Space')");
    assert.equal((await server<{ ok: boolean }>("select grant_workspace_creator('missing@test.dev') ok"))[0].ok, false);
    await allowWorkspaces(f.db, first);
  });
});

describe("project assignment", () => {
  const add = (by: string, project: string, user: string, role: string | null = null) =>
    f.rows(by, "insert into project_members (project_id,workspace_id,user_id,project_role) values ($1,$2,$3,$4) returning user_id", [project, f.ws, user, role]);

  test("owners and admins assign, set a project role, change it and remove", async () => {
    for (const by of [f.u.owner, f.u.admin]) {
      const project = await f.project(f.u.owner, f.ws, by === f.u.owner ? "OAS" : "AAS");
      const both = await f.rows(by, "insert into project_members (project_id,workspace_id,user_id) values ($1,$2,$3),($1,$2,$4) returning user_id", [project, f.ws, f.u.dev, f.u.qa]);
      assert.equal(both.length, 2);
      await add(by, project, f.u.pm, "project_manager");
      assert.equal((await f.rows(by, "update project_members set project_role='qa' where project_id=$1 and user_id=$2 returning user_id", [project, f.u.dev])).length, 1);
      assert.equal((await f.rows(by, "delete from project_members where project_id=$1 and user_id=$2 returning user_id", [project, f.u.dev])).length, 1);
      await assert.rejects(add(by, project, f.u.qa), /duplicate key/);
    }
  });
  test("only active members of the workspace can be assigned", async () => {
    await assert.rejects(add(f.u.owner, f.web, f.u.rival), /foreign key|member/i);
    await assert.rejects(add(f.u.owner, f.web, f.u.nobody), /foreign key|member/i);
    const gone = await newcomer("gone2", "developer");
    await f.rows(f.u.owner, "select remove_member($1,$2)", [f.ws, gone]);
    await assert.rejects(add(f.u.owner, f.web, gone), /member|active|permission/i);
  });
  test("joining a workspace grants no project", async () => {
    const fresh = await newcomer("fresh", "developer");
    assert.equal(await f.count(fresh, "projects"), 0);
    assert.equal(await f.count(fresh, "tasks"), 0);
  });
  test("a project manager works only on their own projects", async () => {
    await f.denied(add(f.u.pmB, f.web, f.u.devB));
    assert.equal((await f.rows(f.u.pmB, "update projects set name='Taken' where id=$1 returning id", [f.web])).length, 0);
    await f.denied(f.task(f.u.pmB, f.web));
    await add(f.u.pmB, f.secret, f.u.dev);
    await f.rows(f.u.pmB, "delete from project_members where project_id=$1 and user_id=$2", [f.secret, f.u.dev]);
    await f.denied(add(f.u.pmB, f.secret, f.u.fresh, "project_manager"));
  });
  test("a manager cannot demote or remove someone an admin made manager of the project", async () => {
    const project = await f.project(f.u.owner, f.ws, "TWO");
    await add(f.u.owner, project, f.u.pm);
    await add(f.u.owner, project, f.u.devB, "project_manager");
    await assert.rejects(f.rows(f.u.pm, "update project_members set project_role=null where project_id=$1 and user_id=$2", [project, f.u.devB]), /Only a workspace admin/);
    await assert.rejects(f.rows(f.u.pm, "delete from project_members where project_id=$1 and user_id=$2", [project, f.u.devB]), /Only a workspace admin/);
  });
  test("developers and clients cannot assign anyone, themselves included", async () => {
    const members = () => n("select count(*) n from project_members where project_id in ($1,$2)", [f.web, f.secret]);
    const before = await members();
    for (const who of [f.u.dev, f.u.qa, f.u.client]) {
      // The refusal must not tell an outsider who else is on the project.
      await assert.rejects(add(who, f.secret, who), (e: Error) => !/clientB/i.test(e.message));
      await assert.rejects(add(who, f.web, f.u.devB));
    }
    assert.equal(await members(), before);
  });
});

describe("client requests", () => {
  let id: string;
  const submit = (by: string, project: string, title = "Add a second tester") =>
    f.one(by, "select submit_client_request($1,'add_qa',$2,'We need more testing before launch.') id", [project, title]);
  const review = (by: string, status: string, note = "") => f.rows(by, "select review_client_request($1,$2,$3)", [id, status, note]);

  test("a client submits for their own project only", async () => {
    id = (await submit(f.u.client, f.web)).id;
    await f.denied(submit(f.u.client, f.secret));
    for (const who of [f.u.dev, f.u.qa, f.u.pm, f.u.rival]) await f.denied(submit(who, f.web));
  });
  test("it is visible to its author and the project's reviewers only", async () => {
    for (const who of [f.u.client, f.u.pm, f.u.admin, f.u.owner]) assert.equal(await f.count(who, "client_requests", "id=$1", [id]), 1);
    for (const who of [f.u.dev, f.u.qa, f.u.pmB, f.u.clientB, f.u.rival]) assert.equal(await f.count(who, "client_requests", "id=$1", [id]), 0);
  });
  test("the manager is told once, with a link to it", async () => {
    const rows = await server<{ priority: string; link: string }>("select priority, link from notifications where user_id=$1 and type='client_request'", [f.u.pm]);
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0], { priority: "important", link: `/w/${f.ws}/requests/${id}` });
    assert.equal(await n("select count(*) n from notifications where user_id=$1 and type='client_request'", [f.u.pmB]), 0);
  });
  test("only reviewers answer, in a valid order, saying why when refusing", async () => {
    for (const who of [f.u.client, f.u.dev, f.u.pmB, f.u.rival]) await f.denied(review(who, "approved"));
    await assert.rejects(review(f.u.pm, "completed", "done"), /cannot move/);
    await assert.rejects(review(f.u.pm, "rejected"), /Say why/);
    await review(f.u.pm, "under_review");
    await review(f.u.pm, "approved", "Agreed from next sprint.");
    const row = await f.one(f.u.client, "select status, reviewer_id, response from client_requests where id=$1", [id]);
    assert.deepEqual(row, { status: "approved", reviewer_id: f.u.pm, response: "Agreed from next sprint." });
    assert.equal(await n("select count(*) n from notifications where user_id=$1 and type='client_request_update'", [f.u.client]), 2);
  });
  test("approval gives the client no authority", async () => {
    await f.denied(f.rows(f.u.client, "insert into project_members (project_id,workspace_id,user_id) values ($1,$2,$3)", [f.web, f.ws, f.u.devB]));
    await f.denied(f.task(f.u.client));
    await f.denied(f.rows(f.u.client, "select create_invitation($1,'q@test.dev','qa','{}')", [f.ws]));
    for (const sql of ["update client_requests set status='completed'", "delete from client_requests",
      "insert into client_requests (workspace_id,project_id,type,title,description) select workspace_id,project_id,type,title,description from client_requests"]) {
      await assert.rejects(f.rows(f.u.client, sql), /permission denied/, sql);
    }
  });
  test("internal notes never reach the client", async () => {
    await f.rows(f.u.pm, "select comment_client_request($1,'Budget is tight',true)", [id]);
    await f.rows(f.u.pm, "select comment_client_request($1,'We start Monday',false)", [id]);
    await f.rows(f.u.client, "select comment_client_request($1,'Thank you',true)", [id]);
    const seen = (await f.rows(f.u.client, "select body from client_request_comments where request_id=$1 order by created_at", [id])).map((r) => r.body);
    assert.deepEqual(seen, ["We start Monday", "Thank you"], "a client cannot mark a message internal either");
    assert.equal(await f.count(f.u.pm, "client_request_comments", "request_id=$1", [id]), 3);
    await f.denied(f.rows(f.u.clientB, "select comment_client_request($1,'hello')", [id]));
  });
});

describe("notices", () => {
  const mine = (user: string, where = "true", params: unknown[] = []) => n(`select count(*) n from notifications where user_id=$1 and ${where}`, [user, ...params]);

  test("a change of access is announced as critical", async () => {
    const mover = await newcomer("mover", "developer");
    await f.rows(f.u.owner, "update workspace_members set role='qa' where workspace_id=$1 and user_id=$2", [f.ws, mover]);
    await f.rows(f.u.owner, "insert into project_members (project_id,workspace_id,user_id) values ($1,$2,$3)", [f.web, f.ws, mover]);
    await f.rows(f.u.owner, "delete from project_members where project_id=$1 and user_id=$2", [f.web, mover]);
    const rows = await server<{ title: string; priority: string }>("select title, priority from notifications where user_id=$1 and type='access_changed' order by created_at", [mover]);
    assert.equal(rows.length, 2);
    assert.match(rows[0].title, /role is now QA/);
    assert.match(rows[1].title, /removed from/);
    assert.ok(rows.every((r) => r.priority === "critical"));
  });
  test("one change tells each person once", async () => {
    const bug = await f.bug(f.u.qa, f.web, "Noisy");
    await f.rows(f.u.owner, "select transition_bug($1,'assigned','',$2)", [bug, f.u.dev]);
    await f.rows(f.u.dev, "select transition_bug($1,'in_progress')", [bug]);
    const before = await mine(f.u.qa);
    await f.rows(f.u.dev, "select transition_bug($1,'fixed','Patched the loop')", [bug]);
    assert.equal(await mine(f.u.qa), before + 1);
  });
  test("nobody is told about their own action", async () => {
    const t = await f.task(f.u.pm, f.web, "Mine");
    const before = await mine(f.u.pm);
    await f.rows(f.u.pm, "update tasks set assignee_id=$2 where id=$1", [t, f.u.pm]);
    assert.equal(await mine(f.u.pm), before);
  });
});

describe("who may be emailed", () => {
  const block = async (id: string) => (await server<{ b: string | null }>("select app.email_block($1) b", [id]))[0].b;
  const outbox = (id: string) => n("select count(*) n from email_outbox where user_id=$1", [id]);
  const byHand = async (email: string) =>
    (await server<{ id: string }>("insert into auth.users (email, email_confirmed_at) values ($1, now()) returning id", [email]))[0].id;

  test("a normal sign-up may; hand-made, reserved and malformed addresses may not", async () => {
    assert.equal(await block(f.u.dev), null);
    assert.equal(await block(await byHand("owner-by-hand@company.dev")), "unverified");
    assert.equal(await block(await byHand("someone@example.com")), "invalid");
    assert.equal(await block(await byHand("not-an-address")), "invalid");
  });
  test("a hand-made account still gets notices in the app, and no mail", async () => {
    const boss = await byHand("boss-by-hand@company.dev");
    assert.equal(await outbox(boss), 0, "no welcome");
    await allowWorkspaces(f.db, boss);
    const ws = (await f.one(boss, "select create_workspace('Boss Space') id")).id;
    const joiner = await createUser(f.db, "joiner@test.dev");
    const { r } = await f.one(boss, "select create_invitation($1,'joiner@test.dev','developer','{}') r", [ws]);
    await f.rows(joiner, "select accept_invitation($1)", [r.token]);
    assert.ok(await f.count(boss, "notifications", "type='member_joined'") === 1, "in the app");
    assert.equal(await outbox(boss), 0, "not by email");
  });
  test("proving the address lets mail through; a refusal stops it again", async () => {
    const id = await byHand("prove@company.dev");
    await server("insert into email_status (user_id,email,token_hash,token_expires_at) values ($1,'prove@company.dev','h1',now()+interval '1 hour')", [id]);
    assert.equal((await server<{ ok: boolean }>("select confirm_email_verification('wrong') ok"))[0].ok, false);
    assert.equal((await server<{ ok: boolean }>("select confirm_email_verification('h1') ok"))[0].ok, true);
    assert.equal(await block(id), null);
    assert.equal((await server<{ ok: boolean }>("select confirm_email_verification('h1') ok"))[0].ok, false, "single use");
    await server("insert into email_outbox (kind,user_id,dedupe_key) values ('welcome',$1,'prove')", [id]);
    await server("select mark_undeliverable('Prove@company.dev','550 no such user')");
    assert.equal(await block(id), "undeliverable");
    assert.equal(await n("select count(*) n from email_outbox where user_id=$1 and status='queued'", [id]), 0);
  });
  test("an address changed without proof must be verified", async () => {
    const id = await createUser(f.db, "mover2@test.dev");
    await server("update auth.users set email='moved@company.dev' where id=$1", [id]);
    assert.equal(await block(id), "unverified");
    const ok = await createUser(f.db, "mover3@test.dev");
    await server("update auth.users set email_change_sent_at=now() where id=$1", [ok]);
    await server("update auth.users set email='proven@company.dev' where id=$1", [ok]);
    assert.equal(await block(ok), null);
  });
  test("signed-in users cannot inspect or change anyone's standing", async () => {
    for (const sql of ["select email_block(auth.uid())", "select mark_undeliverable('dev@test.dev','x')", "select confirm_email_verification('h')", "select * from email_status", "insert into email_status (user_id,email) values (auth.uid(),'x@y.dev')"]) {
      await assert.rejects(f.rows(f.u.dev, sql), /permission denied/, sql);
      await assert.rejects(f.rows(null, sql), /permission denied/, sql);
    }
    assert.deepEqual((await f.one(f.u.dev, "select my_email_status() s")).s, { email: "dev@test.dev", blocked: null, verification_sent_at: null });
  });
  test("a reminder that is deleted and made again is not mailed twice", async () => {
    const t = await f.task(f.u.owner, f.web, "Overdue");
    await f.rows(f.u.owner, "update tasks set assignee_id=$2, due_date=current_date-1 where id=$1", [t, f.u.dev]);
    await server("select run_reminders()");
    const reminders = () => n("select count(*) n from email_outbox where user_id=$1 and kind like '%overdue%'", [f.u.dev]);
    const once = await reminders();
    await f.rows(f.u.dev, "delete from notifications where type='task_overdue'");
    await server("select run_reminders()");
    assert.equal(await reminders(), once);
    const meeting = (await f.one(f.u.owner, "select save_meeting(null,$1,$2,$3) id",
      [f.ws, JSON.stringify({ project_id: f.web, title: "Soon", starts_at: new Date(Date.now() + 3_600_000).toISOString(), ends_at: new Date(Date.now() + 7_200_000).toISOString() }), [f.u.dev]])).id;
    await server("select run_reminders()");
    const soon = () => n("select count(*) n from email_outbox where user_id=$1 and kind='meeting_reminder'", [f.u.dev]);
    assert.equal(await soon(), 1, meeting);
    await f.rows(f.u.dev, "delete from notifications where type='meeting_reminder'");
    await server("select run_reminders()");
    assert.equal(await soon(), 1);
  });
});
