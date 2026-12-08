/** How the parts of a shared sprint are shown to people as one sprint. */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { combineReports, groupSprints, partIds, sprintForProject, sprintKey } from "../src/lib/sprint-groups";
import type { SprintReport } from "../src/lib/types";

const report = (done: number, extra: Partial<SprintReport> = {}): SprintReport => ({
  committed_tasks: done + 1, completed_tasks: done, committed_hours: 8, completed_hours: 4, unestimated_tasks: 0, carried_tasks: 1,
  committed_points: 5, completed_points: 3, unpointed_tasks: 0,
  tasks: [{ id: `t${done}`, key: `K-${done}`, title: "T", status: "done", estimate_hours: 4, completed_at: null }], ...extra,
} as SprintReport);
const part = (id: string, project_id: string, group_id: string | null, status = "planned", extra: object = {}) => ({ id, project_id, group_id, status, report: null as SprintReport | null, completed_at: null as string | null, ...extra });

describe("one entry per sprint", () => {
  const list = [part("a1", "web", "g"), part("solo", "web", null), part("a2", "app", "g", "active")];

  test("keeps the order, gathers the parts and leaves ordinary sprints alone", () => {
    const shown = groupSprints(list);
    assert.deepEqual(shown.map((s) => [s.id, s.parts.map((p) => p.id)]), [["a1", ["a1", "a2"]], ["solo", ["solo"]]]);
    assert.deepEqual(partIds(list, "a2"), ["a1", "a2"]);
    assert.deepEqual(partIds(list, "solo"), ["solo"]);
  });
  test("is active while any part is, and completed only when all are", () => {
    assert.equal(groupSprints(list)[0].status, "active");
    assert.equal(groupSprints([part("x", "web", "g", "completed"), part("y", "app", "g")])[0].status, "planned");
    assert.equal(groupSprints([part("x", "web", "g", "completed"), part("y", "app", "g", "completed")])[0].status, "completed");
  });
  test("adds the saved results together once every part has one", () => {
    const total = combineReports([part("x", "web", "g", "completed", { report: report(1) }), part("y", "app", "g", "completed", { report: report(2) })])!;
    assert.deepEqual([total.committed_tasks, total.completed_tasks, total.carried_tasks, total.committed_points, total.tasks.length], [5, 3, 2, 10, 2]);
    assert.equal(combineReports([part("x", "web", "g", "completed", { report: report(1) }), part("y", "app", "g")]), null);
    const old = combineReports([part("x", "web", "g", "completed", { report: report(1, { committed_points: undefined }) }), part("y", "app", "g", "completed", { report: report(2) })])!;
    assert.equal(old.committed_points, undefined);
  });
});

describe("picking a sprint for a task", () => {
  const list = [part("a1", "web", "g"), part("a2", "app", "g"), part("solo", "web", null)];
  test("one choice covers a shared sprint and follows the task's project", () => {
    assert.equal(sprintKey(list[0]), sprintKey(list[1]));
    assert.equal(sprintForProject(list, "g", "web"), "a1");
    assert.equal(sprintForProject(list, "g", "app"), "a2");
  });
  test("a sprint the project is not part of is dropped", () => {
    assert.equal(sprintForProject(list, "solo", "app"), null);
    assert.equal(sprintForProject(list, "g", "other"), null);
    assert.equal(sprintForProject(list, null, "web"), null);
  });
});
