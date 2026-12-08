import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { calendarChoice, movedTo } from "../src/lib/routes";

test("old list addresses lead to the pages they became", () => {
  assert.equal(movedTo("my-work"), "overview");
  assert.equal(movedTo("backlog"), "tasks?scope=backlog");
  assert.equal(movedTo("backlog", { project: "p1" }), "tasks?scope=backlog&project=p1");
  assert.equal(movedTo("board"), "tasks?layout=board");
  assert.equal(movedTo("board", { view: "mine" }), "tasks?layout=board&scope=mine");
  assert.equal(movedTo("board", { view: "sprint" }), "tasks?layout=board&scope=sprint");
  assert.equal(movedTo("board", { view: "table" }), "tasks");
  assert.equal(movedTo("board", { view: "table", overdue: "1" }), "tasks?scope=overdue");
  assert.equal(movedTo("board", { view: "backlog" }), "tasks?scope=backlog");
});

test("old calendar addresses keep their view and day", () => {
  assert.equal(movedTo("calendar"), "meetings?view=calendar");
  assert.equal(movedTo("calendar", { view: "week", date: "2031-03-10" }), "meetings?view=calendar&mode=week&date=2031-03-10");
  assert.equal(movedTo("calendar", { view: "nonsense", date: "not-a-date" }), "meetings?view=calendar");
});

test("the calendar reads new and older forms of its address", () => {
  const today = "2031-05-05";
  assert.deepEqual(calendarChoice({ view: "calendar" }, today), { mode: "month", date: today });
  assert.deepEqual(calendarChoice({ view: "calendar", mode: "day", date: "2031-03-10" }, today), { mode: "day", date: "2031-03-10" });
  assert.deepEqual(calendarChoice({ view: "agenda" }, today), { mode: "agenda", date: today });
  assert.deepEqual(calendarChoice({ view: "calendar", month: "2031-02" }, today), { mode: "month", date: "2031-02-01" });
  assert.deepEqual(calendarChoice({ view: "calendar", date: "2031-13-40" }, today), { mode: "month", date: today });
});

test("no page redirects to a page that redirects again", () => {
  for (const page of ["my-work", "board", "backlog", "calendar"] as const) {
    const target = movedTo(page).split("?")[0];
    assert.ok(!["my-work", "board", "backlog", "calendar"].includes(target), page);
    assert.ok(!readFileSync(`src/app/w/[workspaceId]/${target}/page.tsx`, "utf8").includes("redirect("), target);
  }
});
