import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { planReset, type PlanInput } from "../scripts/test-data-plan";

const id = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;
const input: PlanInput = {
  demoDomain: "@demo.projectpulse.test",
  users: [{ id: "demo", email: "owner@demo.projectpulse.test" }, { id: "real", email: "person@gmail.com" }],
  workspaces: [
    { id: id(1), name: "[Demo] Internal", owner_id: "demo", is_demo: true },
    { id: id(2), name: "Test sandbox", owner_id: "real", is_demo: false },
    { id: id(3), name: "Client work", owner_id: "real", is_demo: false },
  ],
  members: [{ workspace_id: id(1), user_id: "demo" }, { workspace_id: id(2), user_id: "real" }],
  files: [{ bucket: "exports", path: `${id(1)}/a.zip` }, { bucket: "exports", path: `${id(2)}/b.zip` }, { bucket: "exports", path: `${id(9)}/gone.zip` }, { bucket: "avatars", path: "real/me.png" }],
  named: [],
};

describe("classifying test data", () => {
  test("only explicit markers qualify; a name containing 'test' does not", () => {
    const plan = planReset(input);
    assert.deepEqual(plan.workspaces.map((w) => w.name), ["[Demo] Internal"]);
    assert.deepEqual(plan.users.map((u) => u.id), ["demo"]);
    assert.deepEqual(plan.files.map((f) => f.path), [`${id(1)}/a.zip`, `${id(9)}/gone.zip`]);
    assert.deepEqual(plan.retained.workspaces.map((w) => w.name), ["Test sandbox", "Client work"]);
  });
  test("a demo workspace someone real has joined is kept until named", () => {
    const joined = { ...input, members: [...input.members, { workspace_id: id(1), user_id: "real" }] };
    const plan = planReset(joined);
    assert.equal(plan.workspaces.length, 0);
    assert.equal(plan.users.length, 0, "its owner is kept with it");
    assert.match(plan.warnings[0], /not demo accounts/);
    assert.equal(planReset({ ...joined, named: [id(1)] }).workspaces.length, 1);
  });
  test("the approval code changes with the list", () => {
    const plain = planReset(input), named = planReset({ ...input, named: [id(2)] });
    assert.notEqual(plain.code, named.code);
    assert.equal(planReset(input).code, plain.code);
    assert.ok(named.files.some((f) => f.path === `${id(2)}/b.zip`));
    assert.match(planReset({ ...input, named: ["nope"] }).warnings[0], /No workspace/);
  });
});
