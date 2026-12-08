import assert from "node:assert/strict";
import { test } from "node:test";
import { BUG_STATUSES, optionOf, REQUEST_PRIORITIES, SEVERITIES, TASK_PRIORITIES, TASK_STATUSES } from "../src/lib/constants";
import { bugAssignment } from "../src/lib/email/templates";
import { plainWords } from "../src/lib/glossary";
import { projectCreateSchema, suggestKey } from "../src/lib/schemas";

test("a short code is made from the project name", () => {
  assert.equal(suggestKey("Website"), "WEB");
  assert.equal(suggestKey("Mobile app"), "MA");
  assert.equal(suggestKey("Café Déjà Vu"), "CDV");
  assert.equal(suggestKey("2025 Annual Report"), "AR");
  assert.equal(suggestKey("X"), "PRJ");
  assert.equal(suggestKey("!!!"), "PRJ");
});

test("a code already taken gets a number and stays within six characters", () => {
  assert.equal(suggestKey("Website", ["WEB"]), "WEB2");
  assert.equal(suggestKey("Website", ["WEB", "WEB2"]), "WEB3");
  for (const name of ["Website", "One Two Three Four Five", "A1", "Ünïcode only"]) {
    assert.match(suggestKey(name), /^[A-Z][A-Z0-9]{1,5}$/, name);
  }
});

test("the short code may be left empty, but not be wrong", () => {
  const form = { name: "Website", description: "", client_name: "", client_contact: "", client_ids: [], start_date: "", deadline: "", status: "active", allow_parallel_sprints: false, member_ids: [] };
  assert.equal(projectCreateSchema.safeParse({ ...form, key: "" }).success, true);
  assert.equal(projectCreateSchema.safeParse({ ...form, key: "web" }).data?.key, "WEB");
  assert.equal(projectCreateSchema.safeParse({ ...form, key: "1A" }).success, false);
});

test("screens use plain words while stored values stay the same", () => {
  assert.equal(optionOf(TASK_STATUSES, "backlog").label, "Not planned yet");
  assert.equal(optionOf(TASK_PRIORITIES, "critical").label, "Urgent");
  assert.equal(optionOf(REQUEST_PRIORITIES, "normal").label, "Medium");
  assert.equal(optionOf(BUG_STATUSES, "triaged").label, "Reviewed");
  assert.deepEqual(SEVERITIES.map((s) => s.value), ["critical", "major", "minor", "trivial"]);
  assert.equal(plainWords("Action item assigned to you"), "Follow-up assigned to you");
  assert.equal(plainWords("Action item overdue"), "Follow-up overdue");
  assert.equal(plainWords("Task assigned to you"), "Task assigned to you");
});

test("an email about a serious bug is still marked as serious", () => {
  const mail = bugAssignment({
    recipientName: "Dev", workspace: "Studio", url: "https://example.test/b", appUrl: "https://example.test", settingsUrl: "https://example.test/s",
    itemKey: "WEB-1", itemTitle: "Checkout fails", project: "Website", severity: optionOf(SEVERITIES, "critical").label, priority: "high",
  });
  assert.match(mail.html, /How bad/);
  assert.match(mail.html, /Blocks work/);
});
