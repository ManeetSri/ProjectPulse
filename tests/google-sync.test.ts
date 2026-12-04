/** The worker that sends meetings to Google, against the real migrations and a local stand-in for Google. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { readGoogleConfig } from "../src/lib/google/config";
import { classify } from "../src/lib/google/errors";
import { consentUrl, exchangeCode } from "../src/lib/google/oauth";
import { seal, unseal } from "../src/lib/google/seal";
import { runMeetingSync } from "../src/lib/google/sync";
import { createFixture, type Fixture } from "./helpers/fixture";
import { serviceClient, startGoogle } from "./helpers/google";

let f: Fixture, google: Awaited<ReturnType<typeof startGoogle>>;
const key = randomBytes(32);
const config = () => readGoogleConfig({ GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "secret", GOOGLE_TOKEN_KEY: key.toString("base64"), APP_BASE_URL: "https://pp.netlify.app", GOOGLE_API_BASE: google.base });
const server = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await f.db.query<T>(sql, params)).rows; // eslint-disable-line @typescript-eslint/no-explicit-any
const run = (meeting?: string) => runMeetingSync(serviceClient(f.db), config(), "https://pp.netlify.app", meeting);
const due = () => server("update meeting_sync set next_attempt_at = now() where status = 'pending'");
const meeting = async (id: string) => (await server("select * from meetings where id=$1", [id]))[0];
const eventId = (id: string) => id.replaceAll("-", "");
const schedule = async (data: object = {}, people: string[] = [], guests: string[] = [], id: string | null = null, scope = "this") =>
  (await f.one(f.u.pm, "select schedule_meeting($1,$2,$3,$4,$5,$6) id", [id, scope, f.ws,
    JSON.stringify({ title: "Review", date: "2031-05-05", start_time: "10:00", duration_minutes: 30, timezone: "Asia/Kolkata", project_id: f.web, agenda: "Numbers", ...data }), people, guests])).id as string;
const writes = (from: number) => google.calls.slice(from).filter((c) => c.method !== "GET");

before(async () => {
  f = await createFixture();
  google = await startGoogle();
  await server("insert into google_connection (account_email, refresh_token) values ('central@gmail.com', $1)", [seal(key, "refresh-secret")]);
});
after(async () => { await google.close(); });

describe("settings and tokens", () => {
  test("the consent request asks for offline access to owned calendars only", async () => {
    const url = new URL(consentUrl(readGoogleConfig({ GOOGLE_CLIENT_ID: "c", GOOGLE_CLIENT_SECRET: "s", GOOGLE_TOKEN_KEY: key.toString("base64"), APP_BASE_URL: "https://pp.netlify.app" }), "st"));
    assert.equal(url.origin, "https://accounts.google.com");
    assert.equal(url.searchParams.get("scope"), "openid email https://www.googleapis.com/auth/calendar.events.owned");
    assert.deepEqual([url.searchParams.get("access_type"), url.searchParams.get("prompt"), url.searchParams.get("redirect_uri")], ["offline", "consent", "https://pp.netlify.app/api/google/callback"]);
    assert.equal((await exchangeCode(config(), "test-code")).email, "central@gmail.com");
  });
  test("a stand-in for Google is accepted only on this computer, and a bad key is refused", () => {
    const bad = readGoogleConfig({ GOOGLE_CLIENT_ID: "c", GOOGLE_CLIENT_SECRET: "s", GOOGLE_TOKEN_KEY: "short", APP_BASE_URL: "https://a.app", GOOGLE_API_BASE: "https://evil.example" });
    assert.equal(bad.ready, false);
    assert.equal(bad.problems.length, 2);
    assert.equal(bad.tokenUrl, "https://oauth2.googleapis.com/token");
  });
  test("stored tokens are sealed and tampering is detected", () => {
    const sealed = seal(key, "refresh-secret");
    assert.ok(!sealed.includes("refresh-secret"));
    assert.equal(unseal(key, sealed), "refresh-secret");
    assert.throws(() => unseal(randomBytes(32), sealed));
    assert.throws(() => unseal(key, sealed.slice(0, -3) + "AAA"));
  });
  test("failures are sorted into retry, refuse and reconnect", () => {
    assert.deepEqual([[500, ""], [429, ""], [403, "userRateLimitExceeded"], [403, "forbidden"], [400, "invalid"], [401, ""]].map(([s, r]) => classify(s as number, r as string).outcome),
      ["retry", "retry", "retry", "rejected", "rejected", "blocked"]);
  });
});

describe("creating", () => {
  test("a unique Meet conference is requested and the link stored", async () => {
    const id = await schedule({}, [f.u.dev], ["vendor@partner.com"]);
    const from = google.calls.length;
    await run(id);
    const [insert] = writes(from);
    assert.deepEqual([insert.method, insert.query.get("conferenceDataVersion"), insert.query.get("sendUpdates")], ["POST", "1", "all"]);
    assert.equal(insert.body!.id, eventId(id));
    assert.equal(insert.body!.conferenceData!.createRequest!.conferenceSolutionKey.type, "hangoutsMeet");
    assert.deepEqual(insert.body!.start, { dateTime: "2031-05-05T10:00:00", timeZone: "Asia/Kolkata" });
    assert.deepEqual([insert.body!.guestsCanSeeOtherGuests, insert.body!.guestsCanInviteOthers], [false, false]);
    assert.deepEqual(insert.body!.attendees!.map((a) => a.email).sort(), ["dev@test.dev", "pm@test.dev", "vendor@partner.com"]);
    assert.match(insert.body!.description!, /Agenda:\nNumbers[\s\S]*https:\/\/pp\.netlify\.app\/w\//);
    assert.match((await meeting(id)).meeting_url, /^https:\/\/meet\.google\.com\//);
    assert.equal((await meeting(id)).sync_status, "synced");
    const other = await schedule();
    await run(other);
    assert.notEqual(writes(from)[1].body!.conferenceData!.createRequest!.requestId, insert.body!.conferenceData!.createRequest!.requestId);
    assert.notEqual((await meeting(other)).meeting_url, (await meeting(id)).meeting_url);
  });
  test("while Google is still creating the link there is no link, and nothing is sent twice", async () => {
    google.control.pending = 2;
    const id = await schedule();
    const from = google.calls.length;
    await run(id);
    assert.deepEqual([(await meeting(id)).sync_status, (await meeting(id)).meeting_url], ["pending", ""]);
    await due(); await run(id);
    await due(); await run(id);
    assert.equal((await meeting(id)).sync_status, "synced");
    assert.equal(writes(from).length, 1, "one insert; the rest only asked");
    google.control.pending = 0;
  });
  test("a reply lost after Google made the event does not make a second one", async () => {
    google.control.loseReply = true;
    const id = await schedule();
    const before = google.events.size;
    await run(id);
    assert.equal((await meeting(id)).sync_status, "pending");
    await due(); await run(id);
    assert.equal((await meeting(id)).sync_status, "synced");
    assert.equal(google.events.size, before + 1);
  });
  test("an outage is retried; a refusal is reported to the organiser", async () => {
    google.control.fail.push({ status: 503 });
    const id = await schedule();
    await run(id);
    assert.equal((await meeting(id)).sync_status, "pending");
    await due(); await run(id);
    assert.equal((await meeting(id)).sync_status, "synced");
    google.control.fail.push({ status: 400, reason: "invalid" });
    const bad = await schedule();
    await run(bad);
    assert.equal((await meeting(bad)).sync_status, "failed");
    assert.match((await f.one(f.u.pm, "select meeting_sync_detail($1) d", [bad])).d.error, /refused the meeting details/);
    await f.rows(f.u.pm, "select retry_meeting_sync($1)", [bad]);
    await run(bad);
    assert.equal((await meeting(bad)).sync_status, "synced");
  });
});

describe("changing and cancelling", () => {
  test("an update keeps the conference and people's answers", async () => {
    const id = await schedule({}, [f.u.dev]);
    await run(id);
    const url = (await meeting(id)).meeting_url;
    google.events.get(eventId(id))!.attendees![0].responseStatus = "accepted";
    const answered = google.events.get(eventId(id))!.attendees![0].email;
    await schedule({ title: "Review, moved", start_time: "11:00" }, [f.u.dev], [], id);
    const from = google.calls.length;
    await run(id);
    const [patch] = writes(from);
    assert.equal(patch.method, "PATCH");
    assert.equal(patch.body!.conferenceData, undefined);
    assert.equal(patch.body!.attendees!.find((a) => a.email === answered)!.responseStatus, "accepted");
    assert.equal(google.events.get(eventId(id))!.summary, "Review, moved");
    assert.equal((await meeting(id)).meeting_url, url);
  });
  test("cancelling removes the event, once", async () => {
    const id = await schedule();
    await run(id);
    await f.rows(f.u.pm, "select cancel_meeting($1)", [id]);
    await run(id);
    assert.equal(google.events.get(eventId(id))!.status, "cancelled");
    assert.equal((await meeting(id)).sync_status, "synced");
  });
  test("a meeting restored from trash comes back on the same event", async () => {
    const id = await schedule();
    await run(id);
    await f.rows(f.u.owner, "select soft_delete('meeting',$1)", [id]);
    await run(id);
    await f.rows(f.u.owner, "select restore_record('meeting',$1)", [id]);
    await run(id);
    assert.equal(google.events.get(eventId(id))!.status, "confirmed");
  });
  test("a series is one event with a rule; single changes touch single occurrences", async () => {
    const first = await schedule({ recurrence: { freq: "weekly", interval: 1, weekdays: [1], count: 3 } }, [f.u.dev]);
    const sid = (await meeting(first)).series_id;
    const from = google.calls.length;
    await run(first);
    assert.deepEqual(writes(from)[0].body!.recurrence, ["RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=MO;WKST=MO;COUNT=3"]);
    const rows = await server("select * from meetings where series_id=$1 order by starts_at", [sid]);
    assert.ok(rows.every((r) => r.sync_status === "synced" && r.meeting_url === rows[0].meeting_url));
    await f.rows(f.u.pm, "select cancel_meeting($1,'this')", [rows[1].id]);
    const at = google.calls.length;
    await run(rows[1].id);
    const [change] = writes(at);
    assert.equal(change.method, "PATCH");
    assert.match(change.path, new RegExp(`${eventId(sid)}_20310512T043000Z$`));
    assert.deepEqual(change.body, { status: "cancelled" });
    assert.equal(google.events.get(eventId(sid))!.status, "confirmed", "the series is untouched");
    await f.rows(f.u.pm, "select cancel_meeting($1,'series')", [rows[0].id]);
    await run(rows[0].id);
    assert.equal(google.events.get(eventId(sid))!.status, "cancelled");
  });
});

describe("the connection", () => {
  test("a revoked grant asks for reconnection and loses nothing", async () => {
    await server("update google_connection set access_token = null");
    google.control.revoked = true;
    const id = await schedule();
    await run(id);
    assert.equal((await server("select status from google_connection"))[0].status, "reconnect_required");
    const job = (await server("select status, attempts, error from meeting_sync where meeting_id=$1", [id]))[0];
    assert.deepEqual([job.status, job.attempts], ["pending", 0]);
    assert.match(job.error, /Reconnect/);
    await assert.rejects(schedule(), /not connected/);
    google.control.revoked = false;
    await server("update google_connection set status='connected'");
    await due(); await run(id);
    assert.equal((await meeting(id)).sync_status, "synced");
  });
  test("an expired access token is refreshed and stored sealed", async () => {
    await server("update google_connection set access_expires_at = now()");
    const before = google.control.issued;
    const id = await schedule();
    await run(id);
    assert.equal(google.control.issued, before + 1);
    assert.match((await server("select access_token from google_connection"))[0].access_token, /^v1\./);
  });
});
