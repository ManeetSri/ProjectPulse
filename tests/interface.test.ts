import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { applyChanges, applyToOne, type Change } from "../src/lib/overlay";
import { parseSoundPrefs, shouldPlay, SOUND_DEFAULTS } from "../src/lib/sound";
import { addToast, DURATION, updateToast, type Toast, type ToastKind } from "../src/lib/toasts";

const rows = [{ id: "a", status: "todo" }, { id: "b", status: "todo" }];

describe("changes shown before the server answers", () => {
  test("edits, removals and additions apply only to their own list", () => {
    const changes: Change[] = [
      { table: "tasks", id: "a", patch: { status: "done" } }, { table: "tasks", id: "b", remove: true },
      { table: "tasks", id: "c", insert: { id: "c", status: "backlog" } }, { table: "bugs", id: "a", remove: true },
    ];
    assert.deepEqual(applyChanges(rows, changes, "tasks", { accept: () => true }), [{ id: "a", status: "done" }, { id: "c", status: "backlog" }]);
    assert.deepEqual(rows[0].status, "todo", "the server's rows are not altered");
    assert.equal(applyToOne(rows[1], changes, "tasks"), null);
    assert.equal(applyChanges(rows, changes, "meetings"), rows);
  });
  test("a new record joins only lists it belongs to, and never twice", () => {
    const add: Change[] = [{ table: "tasks", id: "c", insert: { id: "c", status: "done" } }];
    assert.equal(applyChanges(rows, add, "tasks").length, 2);
    assert.equal(applyChanges(rows, add, "tasks", { accept: (r) => r.status === "todo" }).length, 2);
    assert.equal(applyChanges([...rows, { id: "c", status: "old" }], add, "tasks", { accept: () => true }).length, 3);
  });
  test("records without an id of their own can be addressed", () => {
    const people = [{ meeting_id: "m", user_id: "u", response: "pending" }];
    const out = applyChanges(people, [{ table: "attendance", id: "m:u", patch: { response: "accepted" } }], "attendance", { idOf: (p) => `${p.meeting_id}:${p.user_id}` });
    assert.equal(out[0].response, "accepted");
  });
});

const push = (list: Toast[], id: number, kind: ToastKind, message = `m${id}`) => addToast(list, { id, kind, message });

describe("messages", () => {
  test("errors and work in progress stay; others leave, warnings last longest", () => {
    assert.equal(DURATION.error, null);
    assert.equal(DURATION.loading, null);
    assert.ok(DURATION.success! < DURATION.info! && DURATION.info! < DURATION.warning!);
  });
  test("a repeat refreshes the message instead of stacking a copy", () => {
    const list = push(push([], 1, "success", "Saved"), 2, "success", "Saved");
    assert.deepEqual([list.length, list[0].round], [1, 1]);
  });
  test("a full stack gives up passing messages before errors", () => {
    let list = push([], 1, "error");
    for (let id = 2; id <= 6; id++) list = push(list, id, "success");
    assert.equal(list.length, 4);
    assert.ok(list.some((t) => t.id === 1) && list.at(-1)!.id === 6);
  });
  test("progress turns into its result in place", () => {
    const list = updateToast(push([], 1, "loading", "Sending"), 1, { kind: "success", message: "Sent" });
    assert.deepEqual([list.length, list[0].kind, list[0].message], [1, "success", "Sent"]);
  });
});

describe("sounds", () => {
  test("each kind follows its own switch and does not repeat at once", () => {
    assert.ok(shouldPlay("success", SOUND_DEFAULTS, 10_000, 0));
    assert.ok(!shouldPlay("success", SOUND_DEFAULTS, 10_000, 9_000));
    assert.ok(!shouldPlay("error", { actions: false, notifications: true }, 10_000, 0));
    assert.ok(shouldPlay("notify", { actions: false, notifications: true }, 10_000, 0));
    assert.ok(!shouldPlay("notify", { actions: true, notifications: false }, 10_000, 0));
  });
  test("a damaged preference falls back to the defaults", () => {
    assert.deepEqual(parseSoundPrefs("{not json"), SOUND_DEFAULTS);
    assert.deepEqual(parseSoundPrefs('{"actions":false}'), { actions: false, notifications: true });
    assert.deepEqual(parseSoundPrefs(null), SOUND_DEFAULTS);
  });
});
