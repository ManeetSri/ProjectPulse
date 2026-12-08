import assert from "node:assert/strict";
import { test } from "node:test";
import { projectGroups } from "../src/lib/project-tabs";

const all = { requirements: true, documents: true, tests: true, manages: true };
const keys = (g: ReturnType<typeof projectGroups>) => g.flatMap((x) => x.views.map((v) => v.key)).sort();

test("every address that worked before the grouping still has a page", () => {
  assert.deepEqual(keys(projectGroups({ ...all, client: false })),
    ["activity", "backlog", "board", "bugs", "documents", "files", "meetings", "members", "milestones", "overview", "requirements", "settings", "sprints", "tasks", "tests"]);
  assert.deepEqual(keys(projectGroups({ ...all, client: true })), ["bugs", "documents", "files", "meetings", "overview", "requirements", "work"]);
});

test("a project has a handful of groups, fewer for a client", () => {
  assert.deepEqual(projectGroups({ ...all, client: false }).map((g) => g.label), ["Overview", "Work", "Bugs and tests", "Files and docs", "Team and settings"]);
  assert.deepEqual(projectGroups({ ...all, client: true }).map((g) => g.label), ["Overview", "Shared work", "Problems", "Files and docs"]);
});

test("what someone may not open is not offered, and the group is named for what is left", () => {
  const groups = projectGroups({ client: false, requirements: false, documents: false, tests: false, manages: false });
  assert.deepEqual(groups.map((g) => g.label), ["Overview", "Work", "Bugs", "Files and docs", "Team"]);
  assert.deepEqual(keys(groups).filter((k) => ["requirements", "documents", "tests", "settings"].includes(k)), []);
  assert.ok(groups.every((g) => g.views.length > 0));
});
