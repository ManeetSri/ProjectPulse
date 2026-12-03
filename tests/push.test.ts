import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { createContext, runInContext } from "node:vm";
import { deadTokens, planPush, toMessage } from "../src/lib/push-plan";
import { readRegistration, syncAction } from "../src/lib/push-registration";

const note = (id: string, user: string, ws = "w1", type = "task_assigned") => ({ id, user_id: user, workspace_id: ws, type, title: "T", body: "B", link: `/w/${ws}/tasks/${id}` });

describe("choosing push messages", () => {
  const tokens = [{ user_id: "a", token: "a1" }, { user_id: "a", token: "a2" }, { user_id: "b", token: "b1" }];
  const members = [{ user_id: "a", workspace_id: "w1" }, { user_id: "b", workspace_id: "w2" }];
  test("goes to every device of a current member and nowhere else", () => {
    const out = planPush([note("1", "a"), note("2", "b"), note("3", "a", "w2")], tokens, [], members);
    assert.deepEqual(out.map((m) => [m.token, m.data.id]), [["a1", "1"], ["a2", "1"]]);
    assert.equal(out[0].webpush.headers.TTL, "86400");
  });
  test("respects the push preference and refuses a link into another workspace", () => {
    assert.equal(planPush([note("1", "a")], tokens, [{ user_id: "a", type: "task_assigned" }], members).length, 0);
    assert.equal(planPush([{ ...note("1", "a"), link: "/w/w2/tasks/9" }], tokens, [], members).length, 0);
  });
  test("forgets only registrations Firebase calls dead", () => {
    const batch = ["x", "y", "z"].map((t) => toMessage(t, { id: "1", title: "", body: "", link: "/" }));
    assert.deepEqual(deadTokens(batch, [{ error: { code: "messaging/registration-token-not-registered" } }, { error: { code: "messaging/internal-error" } }, {}]), ["x"]);
  });
});

describe("device registration", () => {
  test("is released for another account and replaced after a token refresh", () => {
    const saved = readRegistration(JSON.stringify({ token: "old", user: "a" }));
    assert.equal(syncAction(saved, "b", "new"), "release");
    assert.equal(syncAction(saved, "a", "new"), "replace");
    assert.equal(syncAction(saved, "a", "old"), "none");
    assert.equal(syncAction(null, "a", "new"), "none");
    assert.equal(readRegistration("a-bare-token-from-before"), null);
  });
});

type Client = { url: string; focused: boolean; visibilityState: string; messages: unknown[]; navigated: string[]; postMessage(m: unknown): void; focus(): Promise<void>; navigate(u: string): Promise<void> };
const client = (url: string, focused: boolean): Client => ({
  url, focused, visibilityState: focused ? "visible" : "hidden", messages: [], navigated: [],
  postMessage(m) { this.messages.push(m); }, async focus() {}, async navigate(u) { this.navigated.push(u); },
});

/** Runs the real worker file against a stand-in for the browser's worker scope. */
function worker(open: Client[]) {
  const handlers: Record<string, (e: unknown) => void> = {};
  const shown: [string, Record<string, unknown>][] = [], opened: string[] = [];
  const self = {
    location: { origin: "https://pp.vercel.app" }, skipWaiting() {},
    addEventListener: (name: string, fn: (e: unknown) => void) => { handlers[name] = fn; },
    registration: { showNotification: async (title: string, options: Record<string, unknown>) => { shown.push([title, options]); } },
    clients: { claim: async () => {}, matchAll: async () => open, openWindow: async (u: string) => { opened.push(u); } },
  };
  runInContext(readFileSync(join(import.meta.dirname, "../public/firebase-messaging-sw.js"), "utf8"), createContext({ self, URL }));
  const dispatch = async (name: string, event: Record<string, unknown>) => {
    let work: Promise<unknown> = Promise.resolve();
    handlers[name]({ ...event, waitUntil: (p: Promise<unknown>) => { work = p; } });
    await work;
  };
  const push = (data: unknown) => dispatch("push", { data: { json: () => ({ data }) } });
  const click = (link: string) => dispatch("notificationclick", { notification: { close() {}, data: { link } } });
  return { shown, opened, push, click };
}

describe("service worker", () => {
  test("shows one system notification in the background, tagged so a repeat replaces it", async () => {
    const hidden = client("https://pp.vercel.app/w/1", false);
    const w = worker([hidden]);
    await w.push({ id: "n1", title: "Assigned", body: "WEB-1", link: "/w/1/tasks/2" });
    assert.equal(w.shown.length, 1);
    assert.deepEqual([w.shown[0][0], w.shown[0][1].tag, w.shown[0][1].icon], ["Assigned", "n1", "/icons/icon-192.png"]);
    assert.equal(hidden.messages.length, 0);
  });
  test("hands the message to a focused window instead", async () => {
    const front = client("https://pp.vercel.app/w/1", true);
    const w = worker([front]);
    await w.push({ id: "n1", title: "Assigned", link: "/w/1/tasks/2" });
    assert.equal(w.shown.length, 0);
    assert.equal((front.messages[0] as { type: string }).type, "pp-push");
  });
  test("a click opens or navigates only pages of this site", async () => {
    const open = client("https://pp.vercel.app/w/1", false);
    await worker([open]).click("/w/1/tasks/2");
    assert.deepEqual(open.navigated, ["https://pp.vercel.app/w/1/tasks/2"]);
    for (const bad of ["https://evil.test/x", "//evil.test", "/\\evil.test"]) {
      const w = worker([]);
      await w.click(bad);
      assert.deepEqual(w.opened, ["https://pp.vercel.app/"], bad);
    }
  });
  test("survives a malformed payload", async () => {
    const w = worker([]);
    await w.push(undefined);
    assert.equal(w.shown[0][0], "ProjectPulse");
  });
});
