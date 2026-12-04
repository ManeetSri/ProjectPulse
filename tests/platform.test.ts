import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { allowWorkspaces } from "./helpers/db";
import { createFixture, type Fixture } from "./helpers/fixture";

let f: Fixture;
before(async () => { f = await createFixture(); });

describe("baseline hardening", () => {
  test("every exposed table has row level security", async () => {
    const { rows } = await f.db.query<{ t: string }>("select tablename t from pg_tables where schemaname='public' and not rowsecurity");
    assert.deepEqual(rows, []);
  });
  test("signed-out callers can read no table and run only the invitation lookup", async () => {
    const tables = await f.db.query<{ t: string }>("select c.relname t from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','v') and has_table_privilege('anon', c.oid, 'select,insert,update,delete')");
    assert.deepEqual(tables.rows, []);
    const fns = await f.db.query<{ f: string }>("select p.proname f from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and has_function_privilege('anon', p.oid, 'execute')");
    assert.deepEqual(fns.rows.map((r) => r.f), ["get_invitation"]);
  });
  test("signed-in users cannot run internal write helpers", async () => {
    for (const call of ["app.audit_write($1,null,'x','x',$1,null,null,'{}')", "app.release_work($1,$1,null)", "app.purge_expired()", "app.generate_all_reminders()"]) {
      await f.denied(f.rows(f.u.dev, `select ${call}`, call.includes("$1") ? [f.ws] : []), /permission denied/);
    }
  });
});

describe("workspaces", () => {
  test("slugs are unique and generated", async () => {
    const a = await f.one(f.u.owner, "select slug, status from workspaces where id=$1", [f.ws]);
    assert.deepEqual(a, { slug: "acme-studio", status: "active" });
    await f.denied(f.rows(f.u.nobody, "select create_workspace('Acme Studio')"), /Only workspace administrators/);
    await allowWorkspaces(f.db, f.u.nobody);
    const b = (await f.one(f.u.nobody, "select create_workspace('Acme Studio') id")).id;
    assert.equal((await f.one(f.u.nobody, "select slug from workspaces where id=$1", [b])).slug, "acme-studio-2");
    await f.denied(f.rows(f.u.nobody, "select create_workspace('X y','', 'acme-studio')"), /already taken/);
    await f.denied(f.rows(f.u.nobody, "update workspaces set slug='Bad Slug' where id=$1", [b]), /check constraint/);
  });
  test("one account holds a different role in each workspace and data never crosses over", async () => {
    await f.join("dev", f.rivalWs, f.u.rival, "qa", [f.rivalProject]);
    const mine = await f.rows(f.u.dev, "select workspace_id, role from workspace_members where user_id=$1", [f.u.dev]);
    assert.deepEqual(Object.fromEntries(mine.map((m) => [m.workspace_id, m.role])), { [f.ws]: "developer", [f.rivalWs]: "qa" });
    const a = (await f.one(f.u.dev, "select my_access($1) a", [f.ws])).a, b = (await f.one(f.u.dev, "select my_access($1) a", [f.rivalWs])).a;
    assert.ok(!a.projects[f.web].includes("bug.verify"));
    assert.ok(b.projects[f.rivalProject].includes("bug.verify"));
    assert.ok(!(f.rivalProject in a.projects));
    assert.equal((await f.one(f.u.rival, "select my_access($1) a", [f.ws])).a, null);
    for (const t of ["projects", "tasks", "bugs", "meetings", "attachments", "audit_logs", "activity_logs", "export_jobs", "retention_settings", "workspace_role_permissions"]) {
      assert.equal(await f.count(f.u.rival, t, "workspace_id=$1", [f.ws]), 0, t);
    }
    await f.denied(f.task(f.u.rival, f.web));
    await f.denied(f.rows(f.u.rival, "insert into sprints (project_id,workspace_id,name,start_date,end_date) values ($1,$2,'xx',current_date,current_date)", [f.web, f.rivalWs]));
  });
  test("switching is remembered only for workspaces you belong to", async () => {
    await f.rows(f.u.dev, "select touch_workspace($1)", [f.rivalWs]);
    await f.rows(f.u.dev, "select touch_workspace($1)", [f.ws]);
    await f.rows(f.u.rival, "select touch_workspace($1)", [f.ws]);
    assert.equal((await f.one(f.u.dev, "select last_workspace_id w from profiles where id=$1", [f.u.dev])).w, f.ws);
    assert.notEqual((await f.one(f.u.rival, "select last_workspace_id w from profiles where id=$1", [f.u.rival])).w, f.ws);
  });
  test("a removed member loses access immediately and can be restored with their assignments", async () => {
    await f.task(f.u.owner);
    assert.ok(await f.count(f.u.dev2, "tasks") > 0);
    await f.rows(f.u.admin, "select remove_member($1,$2)", [f.ws, f.u.dev2]);
    assert.equal(await f.count(f.u.dev2, "tasks"), 0);
    assert.equal(await f.count(f.u.dev2, "workspaces", "id=$1", [f.ws]), 0);
    assert.equal((await f.one(f.u.dev2, "select my_access($1) a", [f.ws])).a, null);
    await f.denied(f.rows(f.u.dev, "select reactivate_member($1,$2)", [f.ws, f.u.dev2]));
    await f.rows(f.u.admin, "select reactivate_member($1,$2)", [f.ws, f.u.dev2]);
    assert.ok(await f.count(f.u.dev2, "tasks") > 0);
  });
});

describe("roles and permissions", () => {
  const setRole = (actor: string, target: string, role: string) =>
    f.rows(actor, "update workspace_members set role=$3 where workspace_id=$1 and user_id=$2 returning role", [f.ws, target, role]);

  test("admins perform admin operations", async () => {
    assert.equal((await setRole(f.u.admin, f.u.dev2, "qa")).length, 1);
    await setRole(f.u.admin, f.u.dev2, "developer");
    await f.project(f.u.admin, f.ws, "ADM");
    await f.rows(f.u.admin, "select create_invitation($1,'new@test.dev','developer')", [f.ws]);
  });
  test("nobody can raise their own authority", async () => {
    await f.denied(setRole(f.u.admin, f.u.admin, "owner"), /Only a workspace owner/);
    await f.denied(setRole(f.u.admin, f.u.owner, "developer"), /Only a workspace owner|ranked above/);
    await f.denied(f.rows(f.u.admin, "select remove_member($1,$2)", [f.ws, f.u.owner]), /ranked above/);
    await f.denied(f.rows(f.u.admin, "select transfer_ownership($1,$2)", [f.ws, f.u.admin]), /Only a workspace owner/);
    for (const who of [f.u.dev, f.u.qa, f.u.client, f.u.pm]) {
      assert.equal((await setRole(who, who, "admin")).length, 0);
      await f.denied(f.rows(who, "select set_role_permission($1,'developer','project.access_all',true)", [f.ws]));
    }
    await f.denied(f.rows(f.u.dev, "insert into workspace_role_permissions (workspace_id,role,permission,allowed) values ($1,'developer','project.access_all',true)", [f.ws]), /permission denied/);
    await f.denied(f.rows(f.u.dev, "insert into workspace_members (workspace_id,user_id,role) values ($1,$2,'owner')", [f.rivalWs, f.u.dev]), /permission denied/);
  });
  test("delegated role management cannot be used to escalate", async () => {
    await f.rows(f.u.owner, "select set_role_permission($1,'admin','workspace.export',true)", [f.ws]);
    await f.denied(f.rows(f.u.admin, "select set_role_permission($1,'admin','records.purge',true)", [f.ws]), /below your own/);
    await f.denied(f.rows(f.u.admin, "select set_role_permission($1,'project_manager','records.purge',true)", [f.ws]), /never be granted|do not hold/);
    await f.denied(f.rows(f.u.owner, "select set_role_permission($1,'client','internal.view',true)", [f.ws]), /never be granted/);
    await f.denied(f.rows(f.u.owner, "select set_role_permission($1,'owner','project.view',false)", [f.ws]), /below your own/);
    await f.rows(f.u.owner, "select set_role_permission($1,'admin','workspace.export',null)", [f.ws]);
  });
  test("permissions, not role names, decide what happens", async () => {
    await f.denied(f.project(f.u.pm, f.ws, "PMX"));
    await f.rows(f.u.owner, "select set_role_permission($1,'project_manager','project.create',true)", [f.ws]);
    await f.project(f.u.pm, f.ws, "PMX");
    await f.rows(f.u.owner, "select set_role_permission($1,'project_manager','project.create',null)", [f.ws]);
    await f.rows(f.u.owner, "select set_role_permission($1,'client','bug.create',false)", [f.ws]);
    await f.denied(f.bug(f.u.client));
    await f.rows(f.u.owner, "select set_role_permission($1,'client','bug.create',null)", [f.ws]);
  });
  test("developers cannot touch ownership; QA verifies bugs but administers nothing", async () => {
    await f.denied(f.rows(f.u.dev, "select transfer_ownership($1,$2)", [f.ws, f.u.dev]), /Only a workspace owner/);
    const b = await f.bug(f.u.qa);
    await f.rows(f.u.qa, "select transition_bug($1,'assigned','',$2)", [b, f.u.dev]);
    await f.rows(f.u.dev, "select transition_bug($1,'in_progress')", [b]);
    await f.rows(f.u.dev, "select transition_bug($1,'fixed','done')", [b]);
    await f.rows(f.u.dev, "select transition_bug($1,'ready_for_qa')", [b]);
    await f.rows(f.u.qa, "select transition_bug($1,'verified')", [b]);
    await f.denied(f.rows(f.u.qa, "select create_invitation($1,'z@test.dev','developer')", [f.ws]));
    await f.denied(f.rows(f.u.qa, "select remove_member($1,$2)", [f.ws, f.u.dev]));
    await f.denied(f.project(f.u.qa, f.ws, "QAX"));
  });
  test("the last owner is protected and ownership can be transferred", async () => {
    await f.denied(setRole(f.u.owner, f.u.owner, "admin"), /at least one owner/);
    await f.denied(f.rows(f.u.owner, "select remove_member($1,$2)", [f.ws, f.u.owner]), /at least one owner/);
    await f.denied(f.rows(f.u.owner, "select transfer_ownership($1,$2)", [f.ws, f.u.client]), /team member/);
    await f.rows(f.u.owner, "select transfer_ownership($1,$2)", [f.ws, f.u.admin]);
    assert.equal((await f.one(f.u.admin, "select owner_id o from workspaces where id=$1", [f.ws])).o, f.u.admin);
    await f.rows(f.u.admin, "select transfer_ownership($1,$2,true)", [f.ws, f.u.owner]);
    await setRole(f.u.owner, f.u.admin, "admin");
    assert.equal((await f.one(f.u.owner, "select owner_id o from workspaces where id=$1", [f.ws])).o, f.u.owner);
  });
});

describe("project access", () => {
  test("projects need membership; guessing ids reveals nothing", async () => {
    const t = await f.task(f.u.owner, f.secret, "classified");
    const b = await f.bug(f.u.owner, f.secret, "classified bug");
    for (const who of [f.u.dev, f.u.qa, f.u.pm, f.u.client]) {
      // A project manager may read the project record itself, and nothing inside it.
      assert.equal(await f.count(who, "projects", "id=$1", [f.secret]), who === f.u.pm ? 1 : 0);
      assert.equal(await f.count(who, "tasks", "id=$1", [t]), 0);
      assert.equal(await f.count(who, "bugs", "id=$1", [b]), 0);
      assert.equal((await f.rows(who, "select * from client_tasks($1)", [f.secret])).length, 0);
      await f.denied(f.bug(who, f.secret));
    }
    await f.denied(f.rows(f.u.pm, "insert into project_members (project_id,workspace_id,user_id) values ($1,$2,$3)", [f.secret, f.ws, f.u.pm]));
  });
  test("a project cannot be opened to the whole workspace", async () => {
    await assert.rejects(f.rows(f.u.owner, "update projects set visibility='workspace' where id=$1", [f.secret]), /assigned members only/);
    assert.equal(await f.count(f.u.dev, "projects", "id=$1", [f.secret]), 0);
    assert.equal(await f.count(f.u.pm, "tasks", "project_id=$1", [f.secret]), 0);
    await f.denied(f.rows(f.u.pm, "insert into sprints (project_id,workspace_id,name,start_date,end_date) values ($1,$2,'nope',current_date,current_date)", [f.secret, f.ws]));
    assert.equal((await f.rows(f.u.pm, "update projects set description='x' where id=$1 returning id", [f.secret])).length, 0);
  });
  test("the project role is the person's role on that project, and only admins give a managing one", async () => {
    const setProjectRole = (by: string, user: string, role: string | null) =>
      f.rows(by, "update project_members set project_role=$3 where project_id=$1 and user_id=$2 returning user_id", [f.web, user, role]);
    const sprint = (who: string) => f.rows(who, "insert into sprints (project_id,workspace_id,name,start_date,end_date) values ($1,$2,'Role',current_date,current_date) returning id", [f.web, f.ws]);
    await assert.rejects(setProjectRole(f.u.pm, f.u.dev, "project_manager"), /Only a workspace admin|only/i);
    await f.denied(sprint(f.u.dev));
    await setProjectRole(f.u.owner, f.u.dev, "project_manager");
    assert.equal((await sprint(f.u.dev)).length, 1);
    await setProjectRole(f.u.owner, f.u.dev, null);
    await f.denied(sprint(f.u.dev));
    await setProjectRole(f.u.owner, f.u.pm, "developer");
    await f.denied(sprint(f.u.pm));
    await setProjectRole(f.u.owner, f.u.pm, null);
    for (const role of ["project_admin", "viewer", "owner"]) await assert.rejects(setProjectRole(f.u.owner, f.u.dev, role), /Project Manager, Developer or QA|foreign key/);
    await assert.rejects(setProjectRole(f.u.owner, f.u.client, "developer"), /client cannot hold/i);
  });
  test("removing someone from a project revokes access at once; clients are an admin's business", async () => {
    const remove = (by: string, user: string) => f.rows(by, "delete from project_members where project_id=$1 and user_id=$2 returning user_id", [f.web, user]);
    const add = (by: string, user: string) => f.rows(by, "insert into project_members (project_id,workspace_id,user_id) values ($1,$2,$3)", [f.web, f.ws, user]);
    await assert.rejects(remove(f.u.pm, f.u.client), /Only a workspace admin/);
    await remove(f.u.owner, f.u.client);
    assert.equal(await f.count(f.u.client, "projects", "id=$1", [f.web]), 0);
    assert.equal(await f.count(f.u.client, "bugs"), 0);
    await add(f.u.owner, f.u.client);
    assert.equal(await f.count(f.u.client, "projects", "id=$1", [f.web]), 1);
    await remove(f.u.pm, f.u.dev2);
    assert.equal(await f.count(f.u.dev2, "tasks", "project_id=$1", [f.web]), 0);
    await add(f.u.pm, f.u.dev2);
  });
});

describe("attachments", () => {
  test("visibility levels decide who can fetch the bytes", async () => {
    const b = await f.bug(f.u.client, f.web, "client report");
    const internal = await f.upload(f.u.dev, "bug", b, "trace.log");
    const shared = await f.upload(f.u.qa, "bug", b, "result.txt", { visibility: "client" });
    const mine = await f.upload(f.u.client, "bug", b, "screenshot.txt", { visibility: "project" });
    const hidden = await f.upload(f.u.dev, "bug", b, "notes.txt", { visibility: "private" });
    assert.equal(internal.bucket, "bug-attachments");
    assert.deepEqual(await Promise.all([internal, shared, mine, hidden].map((x) => f.canFetch(f.u.client, x))), [false, true, true, false]);
    assert.deepEqual(await Promise.all([internal, shared, mine, hidden].map((x) => f.canFetch(f.u.qa, x))), [true, true, true, false]);
    assert.equal(await f.canFetch(f.u.dev, hidden), true);
    assert.equal(await f.canFetch(f.u.owner, hidden), false);
    assert.deepEqual(await Promise.all([internal, shared, mine].map((x) => f.canFetch(f.u.rival, x))), [false, false, false]);
    assert.equal(await f.count(f.u.client, "attachments", "id=$1", [internal.id]), 0);
    await f.rows(f.u.dev, "select set_attachment_visibility($1,'private',$2)", [hidden.id, [f.u.qa]]);
    assert.equal(await f.canFetch(f.u.qa, hidden), true);
    await f.denied(f.rows(f.u.dev, "select set_attachment_visibility($1,'client')", [internal.id]), /share files with clients/);
    await f.denied(f.rows(f.u.client, "select set_attachment_visibility($1,'client')", [internal.id]));
    await f.rows(f.u.pm, "select set_attachment_visibility($1,'client')", [internal.id]);
    assert.equal(await f.canFetch(f.u.client, internal), true);
  });
  test("internal meeting and task files stay internal", async () => {
    const m = await f.meeting(f.u.pm, [f.u.client, f.u.dev]);
    const minutes = await f.upload(f.u.dev, "meeting", m, "internal.txt");
    assert.equal(await f.canFetch(f.u.client, minutes), false);
    const t = await f.task(f.u.pm);
    const spec = await f.upload(f.u.pm, "task", t, "spec.txt", { visibility: "client" });
    assert.equal(await f.canFetch(f.u.client, spec), false, "the task itself is not shared");
    await f.rows(f.u.pm, "update tasks set client_visible=true where id=$1", [t]);
    assert.equal(await f.canFetch(f.u.client, spec), true);
    await f.denied(f.upload(f.u.client, "task", t, "x.txt"));
  });
  test("dangerous types, oversizes and unreserved paths are rejected", async () => {
    const b = await f.bug(f.u.dev);
    for (const name of ["run.exe", "page.html", "icon.svg", "script.sh", "x.pdf.js"]) await f.denied(f.upload(f.u.dev, "bug", b, name), /not allowed/);
    await f.denied(f.upload(f.u.dev, "bug", b, "a.txt", { mime: "application/x-msdownload" }), /not allowed/);
    await f.denied(f.upload(f.u.dev, "bug", b, "a.txt", { size: 10485761 }), /10 MB/);
    const path = `${f.ws}/${f.web}/bug/${b}/forged.txt`;
    await f.denied(f.rows(f.u.dev, "insert into storage.objects (bucket_id,name,owner_id) values ('bug-attachments',$1,$2)", [path, f.u.dev]));
    await f.denied(f.rows(f.u.dev, "insert into attachments (workspace_id,project_id,entity_type,entity_id,bucket,storage_path,file_name,mime_type,size_bytes,visibility) values ($1,$2,'bug',$3,'bug-attachments',$4,'f','text/plain',1,'client')", [f.ws, f.web, b, path]), /permission denied/);
    const { r } = await f.one(f.u.dev, "select begin_upload('bug',$1,'../../etc/pass wd.txt','text/plain',5) r", [b]);
    assert.ok(!r.path.includes("..") && !r.path.includes(" "));
    await f.denied(f.rows(f.u.dev, "select finalize_upload($1)", [r.id]), /did not finish/);
    await f.denied(f.rows(f.u.qa, "insert into storage.objects (bucket_id,name,owner_id) values ($1,$2,$3)", [r.bucket, r.path, f.u.qa]));
  });
  test("files cannot be overwritten or physically removed through the API", async () => {
    const b = await f.bug(f.u.dev);
    const file = await f.upload(f.u.dev, "bug", b, "keep.txt");
    assert.equal((await f.rows(f.u.dev, "delete from storage.objects where bucket_id=$1 and name=$2 returning id", [file.bucket, file.path])).length, 0);
    await f.denied(f.rows(f.u.dev, "insert into storage.objects (bucket_id,name,owner_id) values ($1,$2,$3)", [file.bucket, file.path, f.u.dev]));
    await f.rows(f.u.dev, "select soft_delete('attachment',$1)", [file.id]);
    assert.equal(await f.canFetch(f.u.dev, file), false);
    await assert.rejects(f.rows(f.u.dev, "select restore_record('attachment',$1)", [file.id]), /Only a workspace admin can restore/);
    await f.rows(f.u.owner, "select restore_record('attachment',$1)", [file.id]);
    assert.equal(await f.canFetch(f.u.dev, file), true);
  });
  test("workspace logos are readable by members and writable by admins only", async () => {
    const path = `${f.ws}/logo/abc.png`;
    const put = (uid: string) => f.rows(uid, "insert into storage.objects (bucket_id,name,owner_id) values ('workspace-assets',$1,$2)", [path, uid]);
    await f.denied(put(f.u.dev));
    await f.denied(put(f.u.rival));
    await put(f.u.owner);
    await f.rows(f.u.owner, "update workspaces set logo_path=$2 where id=$1", [f.ws, path]);
    assert.equal(await f.canFetch(f.u.client, { bucket: "workspace-assets", path }), true);
    assert.equal(await f.canFetch(f.u.rival, { bucket: "workspace-assets", path }), false);
    await f.denied(f.rows(f.u.owner, "update workspaces set logo_path=$2 where id=$1", [f.ws, `${f.rivalWs}/logo/x.png`]), /Invalid logo path/);
  });
});

describe("audit log", () => {
  const entries = (uid: string, where: string, params: unknown[]) => f.rows(uid, `select * from audit_logs where ${where} order by created_at`, params);

  test("changes record who, what, which record, and the old and new values", async () => {
    const t = await f.task(f.u.pm, f.web, "Audit me");
    await f.rows(f.u.pm, "update tasks set priority='critical', assignee_id=$2, due_date='2031-05-01', title='Audited' where id=$1", [t, f.u.dev]);
    const log = await entries(f.u.owner, "entity_id=$1", [t]);
    assert.deepEqual(log.map((e) => e.action).sort(), ["task.assigned", "task.created", "task.deadline_changed", "task.priority_changed", "task.updated"]);
    const priority = log.find((e) => e.action === "task.priority_changed")!;
    assert.deepEqual([priority.old_values, priority.new_values], [{ priority: "medium" }, { priority: "critical" }]);
    assert.equal(priority.actor_id, f.u.pm);
    assert.equal(priority.project_id, f.web);
    assert.match(priority.actor_label, /pm@test.dev/);
    assert.equal(new Set(log.filter((e) => e.action !== "task.created").map((e) => e.request_id)).size, 1, "one request id per transaction");
  });
  test("bug lifecycle, roles, membership, projects and meetings are tracked", async () => {
    const actions = new Set((await entries(f.u.owner, "workspace_id=$1", [f.ws])).map((e) => e.action));
    for (const a of ["workspace.created", "member.added", "member.removed", "member.restored", "member.role_changed", "workspace.owner_changed",
      "invitation.created", "invitation.accepted", "project.created", "project.member_added", "project.member_removed",
      "bug.created", "bug.assigned", "bug.resolved", "bug.verified", "meeting.created", "meeting.participant_added", "attachment.uploaded",
      "attachment.visibility_changed", "attachment.deleted", "attachment.restored", "role.permission_changed"]) assert.ok(actions.has(a), a);
  });
  test("secrets never reach the log", async () => {
    const { rows } = await f.db.query<{ n: number }>("select count(*)::int n from audit_logs where coalesce(old_values,'{}')::text || coalesce(new_values,'{}')::text ~ '\"(token_hash|token|password)\"'");
    assert.equal(rows[0].n, 0);
  });
  test("entries cannot be forged, edited or removed", async () => {
    for (const who of [f.u.owner, f.u.dev]) {
      await f.denied(f.rows(who, "insert into audit_logs (workspace_id,action,entity_type,request_id) values ($1,'x','y',gen_random_uuid())", [f.ws]), /permission denied/);
      await f.denied(f.rows(who, "update audit_logs set action='x'"), /permission denied/);
      await f.denied(f.rows(who, "delete from audit_logs"), /permission denied/);
    }
    await assert.rejects(f.db.query("delete from audit_logs"), /append-only/);
    await assert.rejects(f.db.query("update audit_logs set action='x'"), /append-only/);
  });
  test("reading is limited by permission", async () => {
    // Project managers no longer read the audit log; it is for admins and owners.
    for (const who of [f.u.pm, f.u.dev, f.u.qa, f.u.client, f.u.rival]) assert.equal(await f.count(who, "audit_logs", "workspace_id=$1", [f.ws]), 0);
    assert.equal(await f.count(f.u.pm, "audit_logs", "project_id=$1", [f.web]), 0);
    assert.ok(await f.count(f.u.admin, "audit_logs", "workspace_id=$1", [f.ws]) > 20, "admins read the log");
    assert.ok(await f.count(f.u.owner, "audit_logs", "project_id=$1", [f.web]) > 0, "owners read project entries");
    await f.denied(f.rows(f.u.pm, "select record_audit_export($1,$2,'{}')", [f.ws, f.web]));
    await f.denied(f.rows(f.u.dev, "select record_audit_export($1,null,'{}')", [f.ws]));
    await f.rows(f.u.owner, "select record_audit_export($1,null,'{}')", [f.ws]);
  });
});

describe("soft deletion and recovery", () => {
  test("deleted records leave views and reports and come back on restore", async () => {
    const t = await f.task(f.u.pm, f.web, "Disposable");
    const total = async () => Number((await f.one(f.u.owner, "select total_tasks n from project_progress($1) where project_id=$2", [f.ws, f.web])).n);
    const n = await total();
    await f.rows(f.u.pm, "select soft_delete('task',$1,'duplicate')", [t]);
    assert.equal(await f.count(f.u.owner, "tasks", "id=$1", [t]), 0);
    assert.equal(await total(), n - 1);
    const trash = await f.rows(f.u.admin, "select * from list_trash($1) where id=$2", [f.ws, t]);
    assert.deepEqual([trash[0].type, trash[0].deletion_reason, trash[0].deleted_by, trash[0].blocker], ["task", "duplicate", f.u.pm, null]);
    for (const who of [f.u.pm, f.u.dev]) {
      assert.equal((await f.rows(who, "select * from list_trash($1) where id=$2", [f.ws, t])).length, 0);
      await f.denied(f.rows(who, "select restore_record('task',$1)", [t]));
    }
    await f.rows(f.u.admin, "select restore_record('task',$1)", [t]);
    assert.equal(await total(), n);
  });
  test("deletion columns cannot be written directly", async () => {
    const t = await f.task(f.u.pm);
    await f.denied(f.rows(f.u.pm, "update tasks set deleted_at=now() where id=$1", [t]), /trash|managed/);
    await f.denied(f.rows(f.u.pm, "delete from tasks where id=$1", [t]), /permission denied/);
    await f.denied(f.rows(f.u.owner, "update projects set deleted_at=now() where id=$1", [f.web]), /permission denied/);
  });
  test("a restored sprint gets its tasks back, and parents are restored first", async () => {
    const p = await f.project(f.u.owner, f.ws, "SPR");
    const s = (await f.one(f.u.owner, "insert into sprints (project_id,workspace_id,name,start_date,end_date) values ($1,$2,'One',current_date,current_date+7) returning id", [p, f.ws])).id;
    const t = (await f.one(f.u.owner, "insert into tasks (project_id,title,sprint_id) values ($1,'planned',$2) returning id", [p, s])).id;
    await f.rows(f.u.owner, "select soft_delete('sprint',$1)", [s]);
    assert.deepEqual(await f.one(f.u.owner, "select sprint_id, status from tasks where id=$1", [t]), { sprint_id: null, status: "backlog" });
    await f.rows(f.u.owner, "select restore_record('sprint',$1)", [s]);
    assert.deepEqual(await f.one(f.u.owner, "select sprint_id, status from tasks where id=$1", [t]), { sprint_id: s, status: "todo" });

    await f.rows(f.u.owner, "select soft_delete('task',$1)", [t]);
    await f.rows(f.u.owner, "select soft_delete('project',$1)", [p]);
    assert.equal(await f.count(f.u.owner, "sprints", "project_id=$1", [p]), 0);
    await f.denied(f.rows(f.u.owner, "select restore_record('task',$1)", [t]), /Restore the project first/);
    const result = (await f.one(f.u.owner, "select bulk_restore($1) r", [JSON.stringify([{ type: "task", id: t }, { type: "project", id: p }])])).r;
    assert.ok(result.every((x: { ok: boolean }) => x.ok), JSON.stringify(result));
    assert.equal(await f.count(f.u.owner, "tasks", "id=$1", [t]), 1);
  });
  test("permanent deletion needs authority, an elapsed window and confirmation", async () => {
    const b = await f.bug(f.u.dev);
    const file = await f.upload(f.u.dev, "bug", b, "purge-me.txt");
    await f.rows(f.u.owner, "select soft_delete('bug',$1)", [b]);
    await f.denied(f.rows(f.u.pm, "select purge_record('bug',$1,'DELETE')", [b]));
    await f.denied(f.rows(f.u.admin, "select purge_record('bug',$1,'DELETE')", [b]), /recovery window/);
    await f.denied(f.rows(f.u.owner, "select purge_record('bug',$1,'DELETE')", [b]), /recovery window/);
    await f.db.query("update bugs set deleted_at = now() - interval '31 days' where id=$1", [b]);
    await f.denied(f.rows(f.u.owner, "select purge_record('bug',$1,'yes')", [b]), /Type DELETE/);
    await f.rows(f.u.owner, "select purge_record('bug',$1,'DELETE')", [b]);
    assert.equal(Number((await f.db.query<{ n: number }>("select count(*)::int n from bugs where id=$1", [b])).rows[0].n), 0);
    assert.ok(await f.count(f.u.owner, "audit_logs", "entity_id=$1 and action='bug.purged'", [b]) === 1);
    const queued = await f.rows(f.u.owner, "select id, bucket, path from storage_cleanup where path=$1", [file.path]);
    assert.equal(queued.length, 1);
    // Queued bytes are readable and removable by nobody through the API; the server removes them.
    assert.equal(await f.canFetch(f.u.owner, file), false);
    assert.equal((await f.rows(f.u.owner, "delete from storage.objects where bucket_id=$1 and name=$2 returning id", [file.bucket, file.path])).length, 0);
    await f.rows(f.u.owner, "select ack_cleanup($1)", [[queued[0].id]]);
    assert.equal(await f.count(f.u.owner, "storage_cleanup", "path=$1", [file.path]), 1, "not acknowledged while the object exists");
    await f.db.query("delete from storage.objects where bucket_id=$1 and name=$2", [file.bucket, file.path]);
    await f.rows(f.u.owner, "select ack_cleanup($1)", [[queued[0].id]]);
    assert.equal(await f.count(f.u.owner, "storage_cleanup", "path=$1", [file.path]), 0);
  });
  test("nothing is purged automatically unless a workspace opts in", async () => {
    const t = await f.task(f.u.owner);
    await f.rows(f.u.owner, "select soft_delete('task',$1)", [t]);
    await f.db.query("update tasks set deleted_at = now() - interval '400 days' where id=$1", [t]);
    const alive = async () => Number((await f.db.query<{ n: number }>("select count(*)::int n from tasks where id=$1", [t])).rows[0].n);
    await f.db.query("select app.purge_expired()");
    assert.equal(await alive(), 1);
    await f.denied(f.rows(f.u.pm, "select set_retention($1,7,true)", [f.ws]));
    await f.rows(f.u.owner, "select set_retention($1,500,true)", [f.ws]);
    await f.db.query("select app.purge_expired()");
    assert.equal(await alive(), 1);
    await f.rows(f.u.owner, "select set_retention($1,30,true)", [f.ws]);
    await f.db.query("select app.purge_expired()");
    assert.equal(await alive(), 0);
    await f.rows(f.u.owner, "select set_retention($1,30,false)", [f.ws]);
  });
  test("workspaces go to trash only when archived and only by an owner", async () => {
    const w = (await f.one(f.u.nobody, "select create_workspace('Temp Space') id")).id;
    await f.project(f.u.nobody, w, "TMP");
    await f.denied(f.rows(f.u.nobody, "select trash_workspace($1)", [w]), /Archive/);
    await f.rows(f.u.nobody, "update workspaces set archived_at=now() where id=$1", [w]);
    await f.denied(f.rows(f.u.rival, "select trash_workspace($1)", [w]));
    await f.rows(f.u.nobody, "select trash_workspace($1)", [w]);
    assert.equal(await f.count(f.u.nobody, "workspaces", "id=$1", [w]), 0);
    assert.equal((await f.rows(f.u.nobody, "select * from list_trashed_workspaces()")).length, 1);
    await f.rows(f.u.nobody, "select restore_workspace($1)", [w]);
    await f.rows(f.u.nobody, "select trash_workspace($1)", [w]);
    await f.denied(f.rows(f.u.nobody, "select purge_workspace($1,'Temp Space')", [w]), /recovery window/);
    await f.db.query("update workspaces set deleted_at = now() - interval '31 days' where id=$1", [w]);
    await f.denied(f.rows(f.u.nobody, "select purge_workspace($1,'wrong')", [w]), /exactly/);
    await f.rows(f.u.nobody, "select purge_workspace($1,'Temp Space')", [w]);
    const left = await f.db.query<{ p: number; a: number }>("select (select count(*)::int from projects where workspace_id=$1) p, (select count(*)::int from audit_logs where workspace_id=$1 and action='workspace.purged') a", [w]);
    assert.deepEqual(left.rows[0], { p: 0, a: 1 });
  });
});

describe("export", () => {
  const create = async (uid: string, options: object = {}, format = "zip") =>
    (await f.one(uid, "select create_export($1,$2,$3) id", [f.ws, format, JSON.stringify(options)])).id as string;
  async function data(uid: string, options: object) {
    const id = await create(uid, options);
    await f.rows(uid, "select start_export($1)", [id]);
    const d = (await f.one(uid, "select export_data($1) d", [id])).d;
    await f.rows(uid, "select fail_export($1,'test')", [id]);
    return d;
  }

  test("only permitted people can export, and only their own workspace", async () => {
    for (const who of [f.u.pm, f.u.dev, f.u.qa, f.u.client, f.u.rival]) await f.denied(create(who));
    await f.denied(create(f.u.owner, { project_ids: [f.rivalProject] }), /does not belong/);
    const d = await data(f.u.owner, {});
    const text = JSON.stringify(d);
    assert.ok(!text.includes(f.rivalWs) && !text.includes(f.rivalProject));
    assert.ok(!/token_hash|encrypted_password/.test(text));
    for (const key of ["workspace", "members", "projects", "tasks", "bugs", "meetings", "action_items", "activity_logs", "audit_logs", "attachments"]) assert.ok(Array.isArray(d[key]), key);
  });
  test("scope and options are honoured, and private files of others are left out", async () => {
    const t = await f.task(f.u.owner, f.secret, "to be binned");
    await f.rows(f.u.owner, "select soft_delete('task',$1)", [t]);
    const without = await data(f.u.owner, { project_ids: [f.secret], categories: ["tasks", "attachments"] });
    const withDeleted = await data(f.u.owner, { project_ids: [f.secret], categories: ["tasks"], include_deleted: true });
    assert.ok(!without.tasks.some((x: { id: string }) => x.id === t));
    assert.ok(withDeleted.tasks.some((x: { id: string }) => x.id === t));
    assert.ok(withDeleted.tasks.every((x: { project_id: string }) => x.project_id === f.secret));
    assert.equal(without.projects, undefined);
    const all = await data(f.u.owner, { categories: ["attachments"] });
    assert.ok(all._omitted_files > 0, "another person's private file is not exported");
    assert.ok(all.attachments.every((a: { visibility: string; uploaded_by: string }) => a.visibility !== "private" || a.uploaded_by === f.u.owner));
  });
  test("the file is private, downloads are authorised and expire", async () => {
    const id = await create(f.u.owner, {}, "json");
    const path = `${f.ws}/${id}/export.json`;
    const put = (uid: string, p = path) => f.rows(uid, "insert into storage.objects (bucket_id,name,owner_id) values ('exports',$1,$2)", [p, uid]);
    await f.denied(put(f.u.owner), /row-level security/);
    await f.rows(f.u.owner, "select start_export($1)", [id]);
    await f.denied(put(f.u.admin));
    await f.denied(f.rows(f.u.admin, "select export_data($1)", [id]));
    await put(f.u.owner);
    await f.rows(f.u.owner, "select finish_export($1,$2,10,'{}')", [id, path]);
    assert.equal((await f.one(f.u.owner, "select authorize_export_download($1) p", [id])).p, path);
    for (const who of [f.u.admin, f.u.dev, f.u.rival]) {
      await f.denied(f.rows(who, "select authorize_export_download($1)", [id]));
      assert.equal(await f.canFetch(who, { bucket: "exports", path }), false);
    }
    await f.db.query("update export_jobs set expires_at = now() - interval '1 minute' where id=$1", [id]);
    await f.denied(f.rows(f.u.owner, "select authorize_export_download($1)", [id]), /not available/);
    assert.equal(await f.canFetch(f.u.owner, { bucket: "exports", path }), false);
    await f.rows(f.u.owner, "select expire_exports($1)", [f.ws]);
    assert.equal((await f.one(f.u.owner, "select status from export_jobs where id=$1", [id])).status, "expired");
    assert.ok(await f.count(f.u.owner, "audit_logs", "entity_id=$1 and action in ('export.requested','export.completed','export.downloaded')", [id]) === 3);
  });
});
