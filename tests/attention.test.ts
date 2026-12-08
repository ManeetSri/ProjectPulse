import assert from "node:assert/strict";
import { test } from "node:test";
import { awaitingApproval, clientAttention, teamAttention, type TeamInput } from "../src/lib/attention";

const base = "/w/ws";
const task = (id: string, over: Partial<TeamInput["tasks"][number]> = {}) => ({ id, key: `WEB-${id}`, title: `Task ${id}`, status: "todo", assignee_id: "me", due_date: null, ...over });
const bug = (id: string, over: Partial<TeamInput["bugs"][number]> = {}) => ({ id, key: `WEB-B${id}`, title: `Bug ${id}`, status: "assigned", assignee_id: "me", reporter_id: "client", ...over });
const input = (over: Partial<TeamInput>): TeamInput => ({ base, userId: "me", today: "2031-03-10", focus: "developer", tasks: [], bugs: [], meetingsToday: [], followUps: [], ...over });
const keys = (list: { key: string }[]) => list.map((a) => a.key);

test("nothing waiting gives an empty list", () => {
  assert.deepEqual(teamAttention(input({})), []);
  assert.deepEqual(clientAttention({ base, userId: "c", approvals: [], bugs: [], replies: [], meetingsToday: [] }), []);
});

test("one thing is named and opened directly, several are counted", () => {
  const one = teamAttention(input({ tasks: [task("1", { due_date: "2031-03-01" })] }));
  assert.deepEqual([one[0].text, one[0].href, one[0].urgent], ["WEB-1 Task 1 is overdue", "/w/ws/tasks/1", true]);
  const two = teamAttention(input({ tasks: [task("1", { due_date: "2031-03-01" }), task("2", { due_date: "2031-03-02" })] }));
  assert.deepEqual([two[0].text, two[0].href], ["2 of your tasks are overdue", "/w/ws/tasks?scope=overdue"]);
});

test("a developer hears about their own work only, late first", () => {
  const list = teamAttention(input({
    tasks: [task("1", { due_date: "2031-03-12" }), task("2", { due_date: "2031-03-01" }), task("3", { due_date: "2031-03-01", assignee_id: "other" }), task("4", { due_date: "2031-03-01", status: "done" })],
    bugs: [bug("1"), bug("2", { assignee_id: "other" }), bug("3", { status: "closed" })],
    meetingsToday: [{ id: "m", title: "Stand-up" }], followUps: [{ meeting_id: "m", title: "Send notes", due_date: null }],
  }));
  assert.deepEqual(keys(list), ["overdue", "fix", "soon", "meetings", "follow-ups"]);
  assert.equal(list[0].href, "/w/ws/tasks/2");
});

test("a tester hears about what is ready to check", () => {
  const list = teamAttention(input({ focus: "tester", tasks: [task("1", { status: "qa_testing", assignee_id: "other" })], bugs: [bug("1", { status: "ready_for_qa" }), bug("2", { status: "reopened" })] }));
  assert.deepEqual(keys(list), ["reopened", "verify", "testing"]);
});

test("a manager hears about the whole team's loose ends", () => {
  const list = teamAttention(input({
    focus: "manager",
    tasks: [task("1", { status: "done" }), task("2", { assignee_id: null }), task("3", { assignee_id: null, status: "backlog" }), task("4", { assignee_id: "other", due_date: "2031-03-01" })],
    bugs: [bug("1", { status: "reported", assignee_id: null })],
    requests: [{ id: "r", title: "Dark mode", status: "pending" }, { id: "s", title: "Old", status: "approved" }],
    meetingRequests: [{ id: "q", title: "Design review" }],
    reviews: [{ task_id: "1", verdict: "changes_requested", created_at: "2031-03-09T10:00:00Z" }],
    unstaffed: [{ name: "Sam" }],
  }));
  assert.deepEqual(keys(list), ["changes", "requests", "overdue", "new-bugs", "unassigned", "meeting-requests", "unstaffed"]);
  // Work not planned yet is not expected to have anyone on it.
  assert.equal(list.find((a) => a.key === "unassigned")!.href, "/w/ws/tasks/2");
});

test("asked-for changes stop showing once the work is picked up or accepted", () => {
  const reviews = [{ task_id: "1", verdict: "changes_requested", created_at: "2031-03-01T00:00:00Z" }];
  assert.deepEqual(keys(teamAttention(input({ focus: "manager", reviews, tasks: [task("1", { status: "in_progress" })] }))), []);
  const later = [...reviews, { task_id: "1", verdict: "accepted", created_at: "2031-03-02T00:00:00Z" }];
  assert.deepEqual(keys(teamAttention(input({ focus: "manager", reviews: later, tasks: [task("1", { status: "done" })] }))), []);
});

test("finished shared work waits for a client until they answer", () => {
  const shared = [
    { id: "a", key: "A", title: "New", status: "done", completed_at: "2031-03-08T09:00:00+00:00" },
    { id: "b", key: "B", title: "Old", status: "done", completed_at: "2031-01-01T09:00:00+00:00" },
    { id: "c", key: "C", title: "Going", status: "in_progress", completed_at: null },
    { id: "d", key: "D", title: "Answered", status: "done", completed_at: "2031-03-08T09:00:00+00:00" },
    { id: "e", key: "E", title: "Redone", status: "done", completed_at: "2031-03-09T09:00:00+00:00" },
  ];
  const reviews = [
    { task_id: "d", verdict: "accepted", created_at: "2031-03-08T10:00:00.123456+00:00" },
    { task_id: "e", verdict: "changes_requested", created_at: "2031-03-05T10:00:00+00:00" },
  ];
  assert.deepEqual(awaitingApproval(shared, reviews, "2031-03-10").map((t) => t.id), ["a", "e"]);
});

test("a client is not told twice about the same finished work", () => {
  const approvals = [{ id: "a", key: "A", title: "Checkout", status: "done", completed_at: "2031-03-08T09:00:00Z" }];
  const list = clientAttention({
    base, userId: "client", approvals, meetingsToday: [],
    bugs: [bug("1", { reporter_id: "client", awaiting_reporter: true }), bug("2", { reporter_id: "other", awaiting_reporter: true })],
    replies: [{ title: "Finished: Checkout", link: "/w/ws/shared/a" }, { title: "Reply on WEB-3", link: "/w/ws/shared/z" }],
  });
  assert.deepEqual(keys(list), ["approve", "questions", "replies"]);
  assert.deepEqual([list[2].text, list[2].href], ["Reply on WEB-3", "/w/ws/shared/z"]);
  assert.equal(list[1].href, "/w/ws/bugs/1");
});
