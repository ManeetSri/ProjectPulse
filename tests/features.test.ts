import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { parseCsv, toCsv } from "../src/lib/csv";
import { dashboardRange, rangeError } from "../src/lib/date-range";
import { guessMapping, prepareRows } from "../src/lib/task-import";

describe("CSV reading", () => {
  test("handles quotes, commas, line breaks, byte order mark and blank lines", () => {
    assert.deepEqual(parseCsv('﻿title,description\r\n"A, b","line 1\nline ""2"""\n\n,\nlast,'), [["title", "description"], ["A, b", 'line 1\nline "2"'], ["last", ""]]);
    assert.throws(() => parseCsv('a,"open'), /never closed/);
  });
  test("reads back what the exporter writes, including neutralised formulas", () => {
    const [headers, ...data] = parseCsv(toCsv([{ title: "=SUM(A1)", labels: "x;y" }]));
    assert.equal(data[0][0], "'=SUM(A1)");
    assert.equal(prepareRows(data, guessMapping(headers), [])[0].title, "=SUM(A1)");
  });
});

describe("task import checks", () => {
  const headers = ["Title", "Priority", "Status", "Type", "Story points", "Assignee", "Start date", "Due date", "Estimate", "Tags"];
  const people = [{ email: "Dev@Test.dev", user_id: "u1" }];
  const check = (cells: string[]) => prepareRows([cells], guessMapping(headers), people)[0];
  test("accepts labels or keys and resolves the assignee", () => {
    const r = check(["Login page", "High", "In Progress", "story", "5", "dev@test.dev", "2031-01-01", "2031-01-09", "3.5", "a; b, a"]);
    assert.deepEqual(r.errors, []);
    assert.deepEqual(r.row, { title: "Login page", description: "", type: "story", status: "in_progress", priority: "high", story_points: "5", estimate_hours: "3.5", start_date: "2031-01-01", due_date: "2031-01-09", assignee_id: "u1", labels: ["a", "b"] });
  });
  test("the words used before and the plain ones both import", () => {
    for (const [priority, status, type] of [["Critical", "Backlog", "Epic"], ["Urgent", "Not planned yet", "Large goal"]]) {
      const r = check(["Old file", priority, status, type, "", "", "", "", "", ""]);
      assert.deepEqual([r.errors, r.row?.priority, r.row?.status, r.row?.type], [[], "critical", "backlog", "epic"], priority);
    }
  });
  test("explains every problem and produces no row", () => {
    const r = check(["x", "soonish", "later", "bug", "1000", "who@test.dev", "01/02/2031", "2031-02-30", "-1", ""]);
    assert.equal(r.row, null);
    assert.equal(r.errors.length, 9);
    assert.match(check(["Ok title", "", "", "", "", "", "2031-02-02", "2031-02-01", "", ""]).errors[0], /before the start/);
  });
});

describe("dashboard date range", () => {
  const today = "2031-03-10";
  test("presets, custom dates and the comparison period", () => {
    const week = dashboardRange({ period: "7" }, null, today);
    assert.deepEqual([week.since, week.until, week.previous], ["2031-03-04", today, { since: "2031-02-25", until: "2031-03-03" }]);
    const custom = dashboardRange({ from: "2031-01-01", to: "2031-01-10" }, { period: 7 }, today);
    assert.deepEqual([custom.since, custom.until, custom.period, custom.days, custom.previous], ["2031-01-01", "2031-01-10", null, 10, { since: "2030-12-22", until: "2030-12-31" }]);
  });
  test("the saved choice applies only when the address asks for nothing", () => {
    assert.equal(dashboardRange({}, { period: 90 }, today).period, 90);
    assert.equal(dashboardRange({}, { from: "bad", to: "worse" }, today).period, 30);
    const bad = dashboardRange({ from: "2031-02-02", to: "2031-02-01" }, { period: 90 }, today);
    assert.deepEqual([bad.period, bad.rejected], [30, true]);
  });
  test("invalid ranges are refused", () => {
    assert.match(rangeError("2031-02-02", "2031-02-01", today)!, /after the end/);
    assert.match(rangeError("2031-04-01", "2031-04-02", today)!, /future/);
    assert.match(rangeError("2031-02-30", "2031-03-01", today)!, /both/);
    assert.match(rangeError("2020-01-01", "2031-03-01", today)!, /two years/);
    assert.equal(rangeError("2031-03-10", "2031-03-10", today), null);
  });
});
