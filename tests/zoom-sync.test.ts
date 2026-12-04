/** The worker that sends meetings to Zoom and the invitations that follow, against the real migrations and a local stand-in for Zoom. */
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { runMeetingMail, type DeliverMail } from "../src/lib/email/meeting-mail";
import type { Calendar } from "../src/lib/email/ics";
import type { RenderedEmail } from "../src/lib/email/layout";
import type { SendResult } from "../src/lib/email/smtp";
import { forgetTokens, zoomApi } from "../src/lib/zoom/api";
import { readZoomConfig } from "../src/lib/zoom/config";
import { classify } from "../src/lib/zoom/errors";
import { runMeetingSync } from "../src/lib/zoom/sync";
import { createFixture, type Fixture } from "./helpers/fixture";
import { pgClient } from "./helpers/supabase";
import { serviceClient, startZoom } from "./helpers/zoom";

const SITE = "https://pp.netlify.app";
let f: Fixture, zoom: Awaited<ReturnType<typeof startZoom>>;
const env = () => ({ ZOOM_ACCOUNT_ID: "acct", ZOOM_CLIENT_ID: "client", ZOOM_CLIENT_SECRET: "secret", ZOOM_API_BASE: zoom.base });
const config = () => readZoomConfig(env());
const server = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await f.db.query<T>(sql, params)).rows; // eslint-disable-line @typescript-eslint/no-explicit-any
const run = (meeting?: string) => runMeetingSync(serviceClient(f.db), config(), SITE, meeting);
const due = () => server("update meeting_sync set next_attempt_at = now() where status = 'pending'");
const meeting = async (id: string) => (await server("select * from meetings where id=$1", [id]))[0];
const zoomId = async (id: string) => (await server("select event_id from meeting_sync j join meetings m on j.meeting_id = m.id or j.series_id = m.series_id where m.id=$1 and j.kind <> 'occurrence'", [id]))[0].event_id as string;
const schedule = async (data: object = {}, people: string[] = [], guests: string[] = [], id: string | null = null, scope = "this") =>
  (await f.one(f.u.pm, "select schedule_meeting($1,$2,$3,$4,$5,$6) id", [id, scope, f.ws,
    JSON.stringify({ title: "Review", date: "2031-05-05", start_time: "10:00", duration_minutes: 30, timezone: "Asia/Kolkata", project_id: f.web, agenda: "Numbers", ...data }), people, guests])).id as string;
const since = (from: number) => zoom.calls.slice(from);

type Sent = { key: string; to: string; mail: RenderedEmail; calendar: Calendar };
const post = async (answer: (to: string) => SendResult = () => ({ ok: true, id: "x", attempts: 1 })) => {
  const sent: Sent[] = [];
  const deliver: DeliverMail = async (_kind, key, to, mail, _name, extra) => { sent.push({ key, to, mail, calendar: extra!.calendar! }); return answer(to); };
  const summary = await runMeetingMail(pgClient(f.db, null), deliver, "team.pulse@gmail.com");
  return { sent, summary };
};
const unfold = (c: Calendar) => c.content.replace(/\r\n /g, "");

before(async () => {
  process.env.APP_BASE_URL = SITE;
  f = await createFixture();
  zoom = await startZoom();
  await server("insert into zoom_connection (account_email) values ('host@gmail.com')");
});
// Each test starts with nothing left over from the one before.
beforeEach(async () => {
  zoom.control.fail.length = 0;
  await server("delete from meeting_sync");
  await server("select set_config('app.bypass','on',false)");
  await server("update meetings set created_at = created_at - interval '2 hours'");
  await server("update meeting_series set created_at = created_at - interval '2 hours'");
  await server("select set_config('app.bypass','',false)");
});
after(async () => { await zoom.close(); });

describe("settings and tokens", () => {
  test("all three credentials are needed, and a stand-in is accepted only on this computer", () => {
    assert.equal(readZoomConfig({}).problems.length, 3);
    const bad = readZoomConfig({ ZOOM_ACCOUNT_ID: "a", ZOOM_CLIENT_ID: "c", ZOOM_CLIENT_SECRET: "s", ZOOM_API_BASE: "https://evil.example" });
    assert.deepEqual([bad.ready, bad.tokenUrl, bad.apiUrl], [false, "https://zoom.us/oauth/token", "https://api.zoom.us/v2"]);
    assert.deepEqual([config().ready, config().apiUrl], [true, `${zoom.base}/v2`]);
  });
  test("failures are sorted into retry, refuse and reconnect", () => {
    assert.deepEqual([[500, 0], [429, 0], [400, 300], [404, 3001], [401, 124], [400, 4711]].map(([s, c]) => classify(s, c).outcome),
      ["retry", "retry", "rejected", "rejected", "blocked", "blocked"]);
  });
  test("one token serves many calls, and a refused token is fetched again once", async () => {
    forgetTokens();
    const before = zoom.control.issued;
    await zoomApi(config()).me();
    await zoomApi(config()).me();
    assert.equal(zoom.control.issued, before + 1);
    zoom.control.expired = zoom.control.issued;
    assert.equal((await zoomApi(config()).me()).email, "host@gmail.com");
    assert.equal(zoom.control.issued, before + 2);
  });
  test("what Zoom replies with is not repeated", async () => {
    zoom.control.fail.push({ status: 400, code: 300 });
    await assert.rejects(zoomApi(config()).me(), (e: Error) => !e.message.includes("secret.host"));
  });
});

describe("creating and changing", () => {
  test("a meeting is made under the host account and its link stored", async () => {
    const id = await schedule({}, [f.u.dev]);
    const from = zoom.calls.length;
    await run(id);
    const [made] = since(from);
    assert.deepEqual([made.method, made.path], ["POST", "/v2/users/host%40gmail.com/meetings"]);
    assert.deepEqual([made.body!.topic, made.body!.type, made.body!.start_time, made.body!.timezone, made.body!.duration], ["Review", 2, "2031-05-05T10:00:00", "Asia/Kolkata", 30]);
    assert.deepEqual(made.body!.settings, { join_before_host: true, jbh_time: 0, waiting_room: false });
    assert.match(made.body!.agenda!, /Agenda:\nNumbers[\s\S]*https:\/\/pp\.netlify\.app\/w\//);
    assert.ok(!JSON.stringify(made.body).includes("@"), "no one's address is given to Zoom");
    assert.match((await meeting(id)).meeting_url, /^https:\/\/us05web\.zoom\.us\/j\/\d+\?pwd=/);
    assert.equal((await meeting(id)).sync_status, "synced");
  });
  test("a change keeps the same meeting and link", async () => {
    const id = await schedule();
    await run(id);
    const url = (await meeting(id)).meeting_url, at = await zoomId(id), from = zoom.calls.length;
    await schedule({ title: "Review, moved", start_time: "11:00" }, [], [], id);
    await run(id);
    assert.deepEqual(since(from).map((c) => [c.method, c.path]), [["PATCH", `/v2/meetings/${at}`]]);
    assert.equal(zoom.meetings.get(at)!.start_time, "2031-05-05T11:00:00");
    assert.equal((await meeting(id)).meeting_url, url);
  });
  test("a meeting deleted inside Zoom is made again with a new link", async () => {
    const id = await schedule();
    await run(id);
    const url = (await meeting(id)).meeting_url;
    zoom.meetings.delete(await zoomId(id));
    await schedule({ start_time: "12:00" }, [], [], id);
    await run(id);
    assert.equal((await meeting(id)).sync_status, "synced");
    assert.notEqual((await meeting(id)).meeting_url, url);
  });
  test("cancelling removes it quietly; one already gone counts as removed", async () => {
    const id = await schedule(), other = await schedule();
    await run(id); await run(other);
    const at = await zoomId(id), from = zoom.calls.length;
    await f.rows(f.u.pm, "select cancel_meeting($1)", [id]);
    await run(id);
    const [removed] = since(from);
    assert.deepEqual([removed.method, removed.query.get("schedule_for_reminder"), removed.query.get("cancel_meeting_reminder")], ["DELETE", "false", "false"]);
    assert.ok(!zoom.meetings.has(at));
    zoom.meetings.delete(await zoomId(other));
    await f.rows(f.u.pm, "select cancel_meeting($1)", [other]);
    await run(other);
    assert.equal((await meeting(other)).sync_status, "synced");
  });
  test("a series is one recurring meeting; changing one date needs no call", async () => {
    const first = await schedule({ recurrence: { freq: "weekly", interval: 1, weekdays: [1], count: 3 } });
    const sid = (await meeting(first)).series_id;
    const from = zoom.calls.length;
    await run(first);
    assert.equal(since(from).length, 1);
    assert.deepEqual([since(from)[0].body!.type, since(from)[0].body!.start_time, since(from)[0].body!.duration], [3, undefined, undefined]);
    const rows = await server("select * from meetings where series_id=$1 order by starts_at", [sid]);
    assert.ok(rows.every((r) => r.sync_status === "synced" && r.meeting_url === rows[0].meeting_url));
    const at = zoom.calls.length;
    await f.rows(f.u.pm, "select cancel_meeting($1,'this')", [rows[1].id]);
    await run(rows[1].id);
    assert.equal(since(at).length, 0);
    assert.equal((await meeting(rows[1].id)).sync_status, "synced");
    await f.rows(f.u.pm, "select cancel_meeting($1,'series')", [rows[0].id]);
    await run(rows[0].id);
    assert.deepEqual(since(at).map((c) => c.method), ["DELETE"]);
  });
});

describe("failures", () => {
  test("an outage is retried; a refusal is reported to the organiser and can be retried", async () => {
    zoom.control.fail.push({ status: 503 });
    const id = await schedule();
    await run(id);
    assert.deepEqual([(await meeting(id)).sync_status, (await meeting(id)).meeting_url], ["pending", ""]);
    await due(); await run(id);
    assert.equal((await meeting(id)).sync_status, "synced");
    zoom.control.fail.push({ status: 400, code: 300 });
    const bad = await schedule();
    await run(bad);
    assert.equal((await meeting(bad)).sync_status, "failed");
    assert.match((await f.one(f.u.pm, "select meeting_sync_detail($1) d", [bad])).d.error, /refused the meeting details/);
    await f.rows(f.u.pm, "select retry_meeting_sync($1)", [bad]);
    await run(bad);
    assert.equal((await meeting(bad)).sync_status, "synced");
  });
  test("refused credentials wait for an administrator and lose nothing", async () => {
    forgetTokens();
    zoom.control.revoked = true;
    const id = await schedule();
    await run(id);
    assert.equal((await server("select status from zoom_connection"))[0].status, "reconnect_required");
    const job = (await server("select status, attempts, error from meeting_sync where meeting_id=$1", [id]))[0];
    assert.deepEqual([job.status, job.attempts], ["pending", 0]);
    assert.match(job.error, /client ID or secret/);
    await assert.rejects(schedule(), /not connected/);
    zoom.control.revoked = false;
    await server("update zoom_connection set status='connected'");
    await due(); await run(id);
    assert.equal((await meeting(id)).sync_status, "synced");
  });
  test("a missing permission says what to do", async () => {
    zoom.control.fail.push({ status: 400, code: 4711 });
    const id = await schedule();
    await run(id);
    assert.match((await server("select error, last_error from meeting_sync, zoom_connection"))[0].error, /scopes listed in SETUP\.md/);
    assert.equal((await server("select status from zoom_connection"))[0].status, "reconnect_required");
    await server("update zoom_connection set status='connected'");
  });
});

describe("invitations", () => {
  test("members and outside guests get the Zoom link with a calendar file", async () => {
    const id = await schedule({}, [f.u.dev], ["vendor@partner.com"]);
    await run(id);
    const link = (await meeting(id)).meeting_url;
    const { sent, summary } = await post();
    assert.equal(summary.sent, 3);
    assert.deepEqual(sent.map((s) => s.to).sort(), ["dev@test.dev", "pm@test.dev", "vendor@partner.com"]);
    const guest = sent.find((s) => s.to === "vendor@partner.com")!, member = sent.find((s) => s.to === "dev@test.dev")!;
    assert.ok(guest.mail.html.includes("Join with Zoom") && guest.mail.text.includes(link));
    assert.ok(!guest.mail.text.includes(`${SITE}/w/`) && !guest.mail.text.includes("dev@test.dev"), "nothing internal reaches a guest");
    assert.ok(member.mail.text.includes(`${SITE}/w/${f.ws}/meetings/${id}`));
    assert.equal(guest.calendar.method, "REQUEST");
    assert.ok(unfold(guest.calendar).includes(`LOCATION:${link}`));
    assert.ok(!unfold(guest.calendar).includes("dev@test.dev"));
    assert.equal((await post()).sent.length, 0, "sent once");
  });
  test("a series is one email listing its dates; cancelling tells everyone", async () => {
    const id = await schedule({ recurrence: { freq: "daily", interval: 1, count: 3 } }, [], ["vendor@partner.com"]);
    await run(id);
    const guest = (await post()).sent.find((s) => s.to === "vendor@partner.com")!;
    assert.equal(guest.calendar.method, "PUBLISH");
    assert.equal(unfold(guest.calendar).match(/BEGIN:VEVENT/g)!.length, 3);
    assert.match(guest.mail.text, /Dates:/);
    await f.rows(f.u.pm, "select cancel_meeting($1,'series')", [id]);
    await run(id);
    const off = (await post()).sent.find((s) => s.to === "vendor@partner.com")!;
    assert.match(off.mail.subject, /^Cancelled:/);
    assert.equal(off.calendar.method, "CANCEL");
    assert.ok(!off.mail.text.includes("zoom.us/j/"), "no link to a meeting that is off");
  });
  test("a mail sign-in problem holds the queue; a refused address is not written to again", async () => {
    const id = await schedule({}, [], ["nobody@partner.com"]);
    await run(id);
    const held = await post(() => ({ ok: false, code: "auth", error: "Sign-in refused", retryable: true, attempts: 1 }));
    assert.deepEqual([held.sent.length, held.summary.retried], [1, 2], "one attempt, the rest wait");
    assert.deepEqual((await server("select distinct status, attempts from meeting_mail")).map((r) => [r.status, r.attempts]), [["queued", 0]]);
    await server("update meeting_mail set next_attempt_at = now()");
    const { summary } = await post((to) => (to === "nobody@partner.com" ? { ok: false, code: "recipient", error: "No such address", retryable: false, attempts: 1 } : { ok: true, id: "x", attempts: 1 }));
    assert.deepEqual([summary.sent, summary.failed], [1, 1]);
    assert.equal((await server("select count(*)::int n from email_suppressions where email='nobody@partner.com'"))[0].n, 1);
  });
});
