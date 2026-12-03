import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { strFromU8, strToU8, unzipSync } from "fflate";
import { toCsv } from "../src/lib/csv";
import { buildExport } from "../src/lib/export-build";
import { BUG_TRANSITIONS, BUG_STATUSES, workflow } from "../src/lib/constants";
import { dateKey, zonedToUtc } from "../src/lib/format";
import { burndown, openedVsClosed, resolution, weekOf } from "../src/lib/metrics";
import { safeNext } from "../src/lib/theme";
import { createDb } from "./helpers/db";

describe("time zones", () => {
  test("wall-clock time converts to UTC, including daylight saving", () => {
    assert.equal(zonedToUtc("2026-01-15", "10:30", "Asia/Kolkata"), "2026-01-15T05:00:00.000Z");
    assert.equal(zonedToUtc("2026-01-15", "10:00", "America/New_York"), "2026-01-15T15:00:00.000Z");
    assert.equal(zonedToUtc("2026-07-15", "10:00", "America/New_York"), "2026-07-15T14:00:00.000Z");
    assert.equal(dateKey("2026-01-15T20:00:00Z", "Asia/Kolkata"), "2026-01-16");
  });
});

describe("report maths", () => {
  const sprint = { start_date: "2026-03-02", end_date: "2026-03-06", status: "active" as const, report: null };
  test("burndown uses hours only when every task is estimated, and leaves the future blank", () => {
    const full = burndown(sprint, [{ estimate_hours: 6, completed_at: "2026-03-03T10:00:00Z" }, { estimate_hours: 2, completed_at: null }], "2026-03-04", "UTC");
    assert.equal(full.unit, "hours");
    assert.deepEqual(full.data.map((d) => d.remaining), [8, 2, 2, null, null]);
    assert.deepEqual(full.data.map((d) => d.ideal), [8, 6, 4, 2, 0]);
    const partial = burndown(sprint, [{ estimate_hours: 6, completed_at: null }, { estimate_hours: null, completed_at: null }], "2026-03-04", "UTC");
    assert.equal(partial.unit, "tasks");
    assert.equal(partial.total, 2);
  });
  test("resolution rate ignores rejected and duplicate reports and is empty without data", () => {
    assert.equal(resolution([]).rate, null);
    const r = resolution([
      { status: "closed", created_at: "2026-01-01T00:00:00Z", resolved_at: "2026-01-03T00:00:00Z" },
      { status: "reported", created_at: "2026-01-01T00:00:00Z", resolved_at: null },
      { status: "duplicate", created_at: "2026-01-01T00:00:00Z", resolved_at: null },
    ]);
    assert.deepEqual([r.valid, r.resolved, r.rate, r.avgDays], [2, 1, 50, 2]);
  });
  test("weekly counts respect the date range", () => {
    assert.equal(weekOf("2026-03-08"), "2026-03-02");
    const rows = openedVsClosed([{ created_at: "2026-03-03T00:00:00Z", closed_at: "2026-03-10T00:00:00Z" }, { created_at: "2026-02-01T00:00:00Z", closed_at: null }], "2026-03-02", "2026-03-15", "UTC");
    assert.deepEqual(rows.map((r) => [r.opened, r.closed]), [[1, 0], [0, 1]]);
  });
});

describe("rules shared with the database", () => {
  test("bug transitions shown in the UI match what the database allows", async () => {
    const db = await createDb();
    const statuses = BUG_STATUSES.map((s) => s.value);
    for (const from of statuses) {
      for (const to of statuses) {
        const { rows } = await db.query<{ ok: boolean }>("select app.bug_transition_allowed($1, $2) ok", [from, to]);
        assert.equal(rows[0].ok, BUG_TRANSITIONS[from].includes(to), `${from} -> ${to}`);
      }
    }
  });
  test("project workflow names override workspace names", () => {
    const f = workflow({ taskLabels: { todo: "Ready", done: "Shipped" }, hiddenTaskStatuses: ["in_review"] }, { taskLabels: { done: "Released" } });
    assert.equal(f.taskStatuses.find((s) => s.value === "todo")?.label, "Ready");
    assert.equal(f.taskStatuses.find((s) => s.value === "done")?.label, "Released");
    assert.ok(!f.boardStatuses.some((s) => s.value === "in_review"));
  });
  test("post-login redirects stay on this site", () => {
    assert.equal(safeNext("/w/abc"), "/w/abc");
    for (const bad of ["https://evil.test", "//evil.test", "/\\evil.test", null]) assert.equal(safeNext(bad), "/");
  });
});

describe("export files", () => {
  const meta = { workspaceId: "w", exportId: "e", exportedAt: "2026-12-03T00:00:00.000Z", options: {} };
  const data = { tasks: [{ id: "1", title: '=HYPERLINK("x")', labels: ["a", "b"], note: 'say "hi", ok' }], attachments: [{ id: "f1", file_name: "../../evil name.txt" }], _omitted_files: 2 };
  test("CSV is quoted and formula injection is neutralised", () => {
    const csv = toCsv(data.tasks);
    assert.equal(csv, 'id,title,labels,note\r\n1,"\'=HYPERLINK(""x"")","[""a"",""b""]","say ""hi"", ok"\r\n');
  });
  test("ZIP holds JSON, CSV, a README, a schema and safely named files", () => {
    const out = buildExport(data, "zip", meta, [{ id: "f1", fileName: "../../evil name.txt", bytes: strToU8("x") }]);
    const entries = unzipSync(out.bytes);
    assert.deepEqual(Object.keys(entries).sort(), ["README.md", "attachments/f1/_.._evil name.txt", "csv/attachments.csv", "csv/tasks.csv", "export.json", "schema.json"]);
    assert.ok(Object.keys(entries).every((k) => !k.split("/").includes("..")));
    const doc = JSON.parse(strFromU8(entries["export.json"]));
    assert.equal(doc.data.tasks[0].id, "1");
    assert.equal(doc.data._omitted_files, undefined);
    assert.match(strFromU8(entries["README.md"]), /2 file\(s\) restricted/);
    assert.deepEqual(out.counts, { tasks: 1, attachments: 1 });
  });
  test("JSON and CSV formats", () => {
    assert.equal(buildExport(data, "json", meta).contentType, "application/json");
    assert.ok(!Object.keys(unzipSync(buildExport(data, "csv", meta).bytes)).includes("export.json"));
  });
});
