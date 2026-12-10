import assert from "node:assert/strict";
import { test } from "node:test";
import { bugResolution, openInvitations, projectHealth, recentlyFinished, testSummary } from "../src/lib/home";
import { teamAttention, type TeamInput } from "../src/lib/attention";
import { homeTasks } from "../src/lib/task-scope";
import type { Task } from "../src/lib/types";

const today = "2031-03-10";
const project = (over: Partial<Parameters<typeof projectHealth>[0]>) => ({ status: "active", due: null, total: 4, done: 1, overdue: 0, critical: 0, ...over });

test("a project says why it needs a look, and only then", () => {
  assert.equal(projectHealth(project({}), today).label, "On track");
  assert.deepEqual(projectHealth(project({ overdue: 2, critical: 1 }), today), { label: "1 bug blocks work, 2 tasks overdue", tone: "warning" });
  assert.equal(projectHealth(project({ due: "2031-03-01" }), today).tone, "danger");
  assert.equal(projectHealth(project({ due: "2031-03-01", total: 4, done: 4 }), today).label, "On track");
  assert.equal(projectHealth(project({ total: 0, done: 0 }), today).label, "No tasks yet");
  assert.equal(projectHealth(project({ status: "completed", due: "2031-03-01" }), today).label, "Completed");
});

test("a tester sees what failed, and which of it has had a fix since", () => {
  const cases = [
    { id: "a", last_result: null, bug_id: null }, { id: "b", last_result: "passed", bug_id: "1" },
    { id: "c", last_result: "failed", bug_id: "1" }, { id: "d", last_result: "blocked", bug_id: "2" }, { id: "e", last_result: "failed", bug_id: null },
  ];
  const summary = testSummary(cases, [{ id: "1", status: "ready_for_qa" }, { id: "2", status: "in_progress" }]);
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
  assert.deepEqual([ids(summary.notRun), ids(summary.failed), ids(summary.blocked), ids(summary.retest)], [["a"], ["c", "e"], ["d"], ["c"]]);
});

test("rejected and duplicate reports are not counted as bugs to fix", () => {
  assert.deepEqual(bugResolution(["verified", "closed", "assigned", "rejected", "duplicate"].map((status) => ({ status }))), { total: 3, fixed: 2 });
});

test("only invitations that can still be used are waiting", () => {
  const rows = [
    { accepted_at: null, revoked_at: null, expires_at: "2031-03-20T00:00:00Z" },
    { accepted_at: "2031-03-01T00:00:00Z", revoked_at: null, expires_at: "2031-03-20T00:00:00Z" },
    { accepted_at: null, revoked_at: "2031-03-01T00:00:00Z", expires_at: "2031-03-20T00:00:00Z" },
    { accepted_at: null, revoked_at: null, expires_at: "2031-03-01T00:00:00Z" },
  ];
  assert.deepEqual(openInvitations(rows, new Date("2031-03-10T00:00:00Z")), [rows[0]]);
});

test("recently finished work comes newest first", () => {
  const row = (id: string, status: string, completed_at: string | null) => ({ id, status, completed_at });
  const rows = [row("old", "done", "2031-01-01T00:00:00Z"), row("a", "done", "2031-03-01T00:00:00Z"), row("b", "done", "2031-03-09T00:00:00Z"), row("c", "todo", null)];
  assert.deepEqual(recentlyFinished(rows, "2031-02-08").map((r) => r.id), ["b", "a"]);
});

test("work under way with no update for a week is raised with its owner", () => {
  const task = (id: string, updated_at: string) => ({ id, key: `WEB-${id}`, title: "Task", status: "in_progress", assignee_id: "me", due_date: null, updated_at });
  const input: TeamInput = { base: "/w/ws", userId: "me", today, focus: "developer", tasks: [task("1", "2031-03-01T10:00:00Z"), task("2", "2031-03-08T10:00:00Z")], bugs: [], meetingsToday: [], followUps: [] };
  const [first, ...others] = teamAttention(input);
  assert.deepEqual([first.key, first.href, others.length], ["stale", "/w/ws/tasks/1", 0]);
});

test("Home's task tabs count every task and send only the first few of each", () => {
  const task = (id: number, over: Partial<Task> = {}) => ({ id: String(id), status: "todo", assignee_id: "me", reporter_id: "other", due_date: `2031-03-${String(30 - id).padStart(2, "0")}`, completed_at: null, ...over }) as Task;
  const rows = [...Array.from({ length: 9 }, (_, i) => task(i + 1)), task(20, { due_date: null }),
    task(21, { status: "done", completed_at: "2031-03-09T10:00:00Z" }), task(22, { status: "done", completed_at: "2031-01-01T10:00:00Z" }), task(23, { assignee_id: "other", reporter_id: "me", due_date: "2031-03-01" })];
  const tabs = homeTasks(rows, { userId: "me", today, since: "2031-02-08", until: today, zone: "UTC" });
  assert.deepEqual([tabs.mine.total, tabs.created.total, tabs.done.total, tabs.overdue.total], [10, 1, 1, 1]);
  // Soonest first, and the task without a date waits at the end.
  assert.deepEqual(tabs.mine.first.map((t) => t.id), ["9", "8", "7", "6", "5", "4"]);
  assert.deepEqual(tabs.done.first.map((t) => t.id), ["21"]);
});
