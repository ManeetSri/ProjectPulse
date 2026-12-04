/** The database side of Google Meet scheduling, attempted as separate signed-in identities. */
import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { createUser } from "./helpers/db";
import { createFixture, type Fixture } from "./helpers/fixture";

let f: Fixture;
const server = async <T = Record<string, any>>(sql: string, params: unknown[] = []) => (await f.db.query<T>(sql, params)).rows; // eslint-disable-line @typescript-eslint/no-explicit-any
export const connect = (db: Fixture["db"]) => db.query("insert into google_connection (account_email, refresh_token) values ('central@gmail.com', 'sealed') on conflict do nothing");

before(async () => {
  f = await createFixture();
  f.u.clientB = await createUser(f.db, "clientB@test.dev");
  await f.join("clientB", f.ws, f.u.owner, "client", [f.secret]);
});

const when = (data: object = {}) => ({ title: "Planning", date: "2031-03-03", start_time: "10:00", duration_minutes: 45, timezone: "Asia/Kolkata", project_id: f.web, ...data });
const schedule = async (by: string, data: object = {}, people: string[] = [], guests: string[] = [], key: string | null = null, meeting: string | null = null, scope = "this") =>
  (await f.one(by, "select schedule_meeting($1,$2,$3,$4,$5,$6,$7) id", [meeting, scope, f.ws, JSON.stringify(when(data)), people, guests, key])).id as string;
const meeting = async (id: string) => (await server("select * from meetings where id=$1", [id]))[0];
const occurrences = async (series: string) => server<{ id: string; title: string; status: string; is_exception: boolean; local: string; starts_at: string; meeting_url: string; sync_status: string }>("select *, to_char(starts_at at time zone timezone, 'YYYY-MM-DD HH24:MI') local from meetings where series_id=$1 order by starts_at", [series]);
const series = async (rule: object, data: object = {}) => {
  const id = await schedule(f.u.pm, { recurrence: rule, ...data }, [f.u.dev]);
  const sid = (await meeting(id)).series_id as string;
  return { id, sid, rows: await occurrences(sid) };
};
const jobs = async (where: string, params: unknown[] = []) => server(`select * from meeting_sync where ${where} order by kind`, params);
const claim = async (id: string | null = null) => server("select * from claim_meeting_sync($1, 25)", [id]);
const payload = async (job: string) => (await server("select meeting_sync_payload($1) p", [job]))[0].p;
const finish = async (job: { id: string; revision: number }, result: object) => (await server("select finish_meeting_sync($1,$2,$3) s", [job.id, job.revision, JSON.stringify(result)]))[0].s;
const deliver = async (id: string, url = "https://meet.google.com/abc-defg-hij") => {
  for (;;) {
    const taken = await claim(id);
    if (!taken.length) return;
    for (const j of taken) await finish(j as never, { outcome: "done", in_google: true, meet_url: url });
  }
};

describe("connecting the account", () => {
  test("nothing can be scheduled until Google is connected", async () => {
    await assert.rejects(schedule(f.u.pm), /not connected/);
    await connect(f.db);
  });
  test("tokens are unreadable and only a named administrator manages the connection", async () => {
    for (const who of [f.u.owner, f.u.admin, f.u.pm, f.u.client, null]) {
      for (const sql of ["select * from google_connection", "select * from google_oauth_states", "select * from meeting_sync", "update google_connection set status='connected'"]) {
        await assert.rejects(f.rows(who, sql), /permission denied/, sql);
      }
    }
    const status = async (who: string) => (await f.one(who, "select google_meet_status() s")).s;
    assert.deepEqual([(await status(f.u.owner)).can_manage, (await status(f.u.owner)).account_email], [true, "central@gmail.com"]);
    for (const who of [f.u.admin, f.u.pm, f.u.client, f.u.dev]) {
      const s = await status(who);
      assert.deepEqual([s.state, s.can_manage, s.account_email], ["connected", false, null], "state only");
    }
  });
});

describe("who may schedule", () => {
  test("owners, admins, managers and clients on their project", async () => {
    for (const who of [f.u.owner, f.u.admin, f.u.pm, f.u.client]) await schedule(who);
  });
  test("developers and QA cannot, even through an override, and neither can outsiders", async () => {
    for (const who of [f.u.dev, f.u.qa, f.u.rival, f.u.nobody]) await f.denied(schedule(who));
    await assert.rejects(f.rows(f.u.owner, "select set_role_permission($1,'developer','meeting.create',true)", [f.ws]), /request meetings/);
    await f.denied(f.meeting(f.u.dev, []));
  });
  test("a client is limited to their own project", async () => {
    await f.denied(schedule(f.u.client, { project_id: f.secret }));
    await f.denied(schedule(f.u.client, { project_id: "" }));
    await f.denied(f.meeting(f.u.client, [], null), /permission/i);
    await assert.rejects(schedule(f.u.client, {}, [f.u.clientB]), /does not have access/);
    await f.denied(f.rows(f.u.client, "insert into project_members (project_id,workspace_id,user_id) values ($1,$2,$3)", [f.web, f.ws, f.u.clientB]));
  });
  test("a client manages the meetings they organise and no others", async () => {
    const mine = await schedule(f.u.client, {}, [f.u.dev]);
    await schedule(f.u.client, { title: "Moved" }, [f.u.dev], [], null, mine);
    assert.equal((await meeting(mine)).title, "Moved");
    const theirs = await schedule(f.u.pm, {}, [f.u.client]);
    await f.denied(schedule(f.u.client, { title: "Hijack" }, [], [], null, theirs));
    await f.denied(f.rows(f.u.client, "select cancel_meeting($1)", [theirs]));
    await f.rows(f.u.client, "select cancel_meeting($1)", [mine]);
  });
  test("a manager of another project cannot touch it", async () => {
    const id = await schedule(f.u.owner, { project_id: f.secret });
    await f.denied(schedule(f.u.pm, { project_id: f.secret }));
    await f.denied(f.rows(f.u.pm, "select cancel_meeting($1)", [id]));
    assert.equal((await f.rows(f.u.pm, "update meetings set status='cancelled' where id=$1 returning id", [id])).length, 0);
  });
  test("someone who may no longer schedule cannot cancel by writing the status", async () => {
    const id = await schedule(f.u.pm);
    await server("update project_members set project_role='developer' where project_id=$1 and user_id=$2", [f.web, f.u.pm]);
    await assert.rejects(f.rows(f.u.pm, "update meetings set status='cancelled' where id=$1 returning id", [id]), /cannot change/);
    await f.denied(f.rows(f.u.pm, "select cancel_meeting($1)", [id]));
    await server("update project_members set project_role=null where project_id=$1 and user_id=$2", [f.web, f.u.pm]);
  });
  test("the link and delivery state cannot be written by hand", async () => {
    const id = await schedule(f.u.pm);
    for (const change of ["meeting_url='https://evil.example/x'", "sync_status='synced'", "provider='manual'", `project_id='${f.secret}'`]) {
      await assert.rejects(f.rows(f.u.owner, `update meetings set ${change} where id=$1`, [id]), /permission denied|managed|cannot be changed/, change);
    }
    await assert.rejects(f.rows(f.u.pm, "select save_meeting(null,$1,$2,'{}')", [f.ws, JSON.stringify({ project_id: f.web, title: "Pasted", starts_at: "2031-01-01T10:00:00Z", ends_at: "2031-01-01T11:00:00Z", meeting_url: "https://zoom.example/1" })]), /Google Meet/);
  });
});

describe("one meeting", () => {
  test("the time is read in the chosen zone", async () => {
    const m = await meeting(await schedule(f.u.pm));
    assert.equal(new Date(m.starts_at).toISOString(), "2031-03-03T04:30:00.000Z");
    assert.equal(new Date(m.ends_at).toISOString(), "2031-03-03T05:15:00.000Z");
    assert.deepEqual([m.provider, m.sync_status, m.meeting_url], ["google_meet", "pending", ""]);
  });
  test("pressing twice makes one meeting", async () => {
    const key = "11111111-2222-4333-8444-555555555555";
    assert.equal(await schedule(f.u.pm, {}, [], [], key), await schedule(f.u.pm, {}, [], [], key));
    assert.equal((await server("select count(*)::int n from meetings where request_key=$1", [key]))[0].n, 1);
  });
  test("bad input is refused", async () => {
    await assert.rejects(schedule(f.u.pm, { date: "2020-01-01" }), /future/);
    await assert.rejects(schedule(f.u.pm, { timezone: "Mars/Base" }), /time zone/);
    await assert.rejects(schedule(f.u.pm, { duration_minutes: 2 }), /duration/);
    for (const bad of ["nope", "a@example.com", "x@y.test", "two@a.com,three@b.com"]) await assert.rejects(schedule(f.u.pm, {}, [], [bad]), /cannot receive mail/, bad);
  });
  test("guests are deduplicated, hidden from other attendees and never get an account", async () => {
    const id = await schedule(f.u.pm, {}, [f.u.dev], ["Vendor@partner.com", "vendor@partner.com", "dev@test.dev"]);
    assert.deepEqual((await server("select email from meeting_guests where meeting_id=$1", [id])).map((r) => r.email), ["vendor@partner.com"]);
    for (const who of [f.u.dev, f.u.client]) assert.equal(await f.count(who, "meeting_guests", "meeting_id=$1", [id]), 0);
    assert.equal(await f.count(f.u.pm, "meeting_guests", "meeting_id=$1", [id]), 1);
    assert.equal((await server("select count(*)::int n from auth.users where email='vendor@partner.com'"))[0].n, 0);
  });
  test("our own calendar file is not also sent, and unverified addresses are left off Google's", async () => {
    const byHand = (await server("insert into auth.users (email, email_confirmed_at) values ('byhand@company.dev', now()) returning id"))[0].id as string;
    await server("insert into workspace_members (workspace_id,user_id,role) values ($1,$2,'developer')", [f.ws, byHand]);
    await server("insert into project_members (project_id,workspace_id,user_id) values ($1,$2,$3)", [f.web, f.ws, byHand]);
    const id = await schedule(f.u.pm, {}, [f.u.dev, byHand], ["vendor@partner.com"]);
    assert.equal((await server("select count(*)::int n from meeting_invitations where meeting_id=$1", [id]))[0].n, 0);
    const p = await payload((await jobs("meeting_id=$1", [id]))[0].id);
    assert.deepEqual(p.attendees.map((a: { email: string }) => a.email).sort(), ["dev@test.dev", "pm@test.dev", "vendor@partner.com"]);
    assert.deepEqual(p.skipped, [{ name: "byhand", reason: "unverified" }]);
    assert.equal((await server("select count(*)::int n from notifications where user_id=$1 and type='meeting_invite'", [byHand]))[0].n, 1, "told in the app");
  });
});

describe("delivery", () => {
  test("a meeting is scheduled only once the link is stored", async () => {
    const id = await schedule(f.u.pm);
    const [job] = await claim(id);
    assert.equal(job.event_id, id.replaceAll("-", ""));
    assert.match(job.event_id, /^[a-v0-9]{32}$/);
    assert.equal((await claim(id)).length, 0, "claimed once");
    assert.equal(await finish(job as never, { outcome: "waiting" }), "pending");
    assert.deepEqual([(await meeting(id)).sync_status, (await meeting(id)).meeting_url], ["pending", ""]);
    await server("update meeting_sync set next_attempt_at=now() where id=$1", [job.id]);
    const [again] = await claim(id);
    assert.equal(again.conference_request_id, job.conference_request_id, "retries reuse the request id");
    await finish(again as never, { outcome: "done", in_google: true, meet_url: "https://meet.google.com/abc-defg-hij" });
    assert.deepEqual([(await meeting(id)).sync_status, (await meeting(id)).meeting_url], ["synced", "https://meet.google.com/abc-defg-hij"]);
  });
  test("failures back off, end with a notice to the organiser, and can be retried", async () => {
    const id = await schedule(f.u.pm);
    const [job] = await claim(id);
    assert.equal(await finish(job as never, { outcome: "retry", error: "Google is unavailable" }), "pending");
    assert.equal((await claim(id)).length, 0, "waits before trying again");
    await server("update meeting_sync set next_attempt_at=now() where id=$1", [job.id]);
    const [second] = await claim(id);
    assert.equal(await finish(second as never, { outcome: "rejected", error: "Invalid attendee" }), "failed");
    assert.equal((await meeting(id)).sync_status, "failed");
    assert.equal((await server("select count(*)::int n from notifications where user_id=$1 and type='meeting_sync_failed'", [f.u.pm]))[0].n, 1);
    assert.equal((await f.one(f.u.pm, "select meeting_sync_detail($1) d", [id])).d.error, "Invalid attendee");
    assert.equal((await f.one(f.u.dev, "select meeting_sync_detail($1) d", [id])).d, null);
    await f.denied(f.rows(f.u.dev, "select retry_meeting_sync($1)", [id]));
    await f.rows(f.u.pm, "select retry_meeting_sync($1)", [id]);
    assert.equal((await claim(id)).length, 1);
  });
  test("a lost connection waits without using up attempts", async () => {
    const id = await schedule(f.u.pm);
    const [job] = await claim(id);
    for (let i = 0; i < 3; i++) {
      assert.equal(await finish(job as never, { outcome: "blocked", error: "Reconnect Google" }), "pending");
    }
    assert.equal((await jobs("id=$1", [job.id]))[0].attempts, 0);
  });
  test("a change made while sending is sent afterwards", async () => {
    const id = await schedule(f.u.pm);
    const [job] = await claim(id);
    await schedule(f.u.pm, { title: "Renamed" }, [], [], null, id);
    assert.equal(await finish(job as never, { outcome: "done", in_google: true, meet_url: "https://meet.google.com/a" }), "pending");
    assert.equal((await payload((await claim(id))[0].id)).title, "Renamed");
  });
  test("an interrupted delivery is taken up again", async () => {
    const id = await schedule(f.u.pm);
    await claim(id);
    await server("update meeting_sync set claimed_at = now() - interval '5 minutes' where meeting_id=$1", [id]);
    assert.equal((await claim(id)).length, 1);
  });
  test("cancelling, trashing and removing a project all remove it from the calendar", async () => {
    const action = async (id: string) => (await payload((await jobs("meeting_id=$1", [id]))[0].id)).action;
    const a = await schedule(f.u.pm), b = await schedule(f.u.pm);
    await deliver(a);
    await f.rows(f.u.pm, "select cancel_meeting($1)", [a]);
    assert.equal(await action(a), "cancel");
    await deliver(b);
    await f.rows(f.u.owner, "select soft_delete('meeting',$1)", [b]);
    assert.deepEqual([(await jobs("meeting_id=$1", [b]))[0].status, await action(b)], ["pending", "cancel"]);
    await f.rows(f.u.owner, "select restore_record('meeting',$1)", [b]);
    assert.equal(await action(b), "upsert");
  });
  test("someone removed from the project leaves the invitation", async () => {
    const id = await schedule(f.u.pm, {}, [f.u.dev2]);
    await deliver(id);
    await f.rows(f.u.owner, "delete from project_members where project_id=$1 and user_id=$2", [f.web, f.u.dev2]);
    const job = (await jobs("meeting_id=$1", [id]))[0];
    assert.equal(job.status, "pending");
    assert.ok(!(await payload(job.id)).attendees.some((a: { email: string }) => a.email === "dev2@test.dev"));
    await f.rows(f.u.owner, "insert into project_members (project_id,workspace_id,user_id) values ($1,$2,$3)", [f.web, f.ws, f.u.dev2]);
  });
});

describe("recurrence", () => {
  const dates = (rows: { local: string }[]) => rows.map((r) => r.local.slice(0, 10));
  test("daily, every N days, by count", async () => {
    const s = await series({ freq: "daily", interval: 3, count: 4 });
    assert.deepEqual(dates(s.rows), ["2031-03-03", "2031-03-06", "2031-03-09", "2031-03-12"]);
    assert.equal((await server("select rrule from meeting_series where id=$1", [s.sid]))[0].rrule, "RRULE:FREQ=DAILY;INTERVAL=3;COUNT=4");
  });
  test("weekly, several days, every second week, until a date", async () => {
    const s = await series({ freq: "weekly", interval: 2, weekdays: [5, 1], until: "2031-03-31" });
    assert.deepEqual(dates(s.rows), ["2031-03-03", "2031-03-07", "2031-03-17", "2031-03-21", "2031-03-31"]);
    assert.equal((await server("select rrule from meeting_series where id=$1", [s.sid]))[0].rrule, "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR;WKST=MO;UNTIL=20310331T182959Z");
  });
  test("a start that is not on a chosen day moves to the first that is", async () => {
    const s = await series({ freq: "weekly", interval: 1, weekdays: [3], count: 2 });
    assert.deepEqual(dates(s.rows), ["2031-03-05", "2031-03-12"]);
  });
  test("monthly by date skips months without it; first and last weekdays", async () => {
    assert.deepEqual(dates((await series({ freq: "monthly", interval: 1, monthday: 31, count: 3 }, { date: "2031-03-31" })).rows), ["2031-03-31", "2031-05-31", "2031-07-31"]);
    assert.deepEqual(dates((await series({ freq: "monthly", interval: 1, ordinal: 1, weekday: 1, count: 3 })).rows), ["2031-03-03", "2031-04-07", "2031-05-05"]);
    const last = await series({ freq: "monthly", interval: 1, ordinal: -1, weekday: 5, count: 2 });
    assert.deepEqual(dates(last.rows), ["2031-03-28", "2031-04-25"]);
    assert.match((await server("select rrule from meeting_series where id=$1", [last.sid]))[0].rrule, /BYDAY=-1FR;COUNT=2$/);
  });
  test("the local time holds across a clock change", async () => {
    const s = await series({ freq: "weekly", interval: 1, weekdays: [1], count: 3 }, { date: "2031-03-03", timezone: "Europe/London", start_time: "09:00" });
    assert.deepEqual(s.rows.map((r) => r.local.slice(11)), ["09:00", "09:00", "09:00"]);
    const utc = s.rows.map((r) => new Date(r.starts_at).getUTCHours());
    assert.deepEqual(utc, [9, 9, 9]);
    const after = await series({ freq: "weekly", interval: 1, weekdays: [1], count: 3 }, { date: "2031-03-24", timezone: "Europe/London", start_time: "09:00" });
    assert.deepEqual(after.rows.map((r) => new Date(r.starts_at).getUTCHours()), [9, 8, 8]);
  });
  test("rules must be bounded and sensible", async () => {
    for (const [rule, why] of [[{ freq: "daily", interval: 1 }, /end date or a number/], [{ freq: "daily", interval: 1, count: 500 }, /2 to 100/],
      [{ freq: "daily", interval: 1, until: "2032-03-03" }, /more than 100/], [{ freq: "weekly", interval: 1, weekdays: [], count: 3 }, /weekday/], [{ freq: "hourly", count: 3 }, /how often/]] as const) {
      await assert.rejects(series(rule), why);
    }
  });
  test("one occurrence can be changed or cancelled without touching the rest", async () => {
    const s = await series({ freq: "daily", interval: 1, count: 4 });
    await deliver(s.id);
    await schedule(f.u.pm, { title: "Special", date: "2031-03-04", start_time: "15:00" }, [f.u.dev], [], null, s.rows[1].id, "this");
    await f.rows(f.u.pm, "select cancel_meeting($1,'this')", [s.rows[2].id]);
    const rows = await occurrences(s.sid);
    assert.deepEqual(rows.map((r) => [r.title, r.status, r.is_exception]), [["Planning", "scheduled", false], ["Special", "scheduled", true], ["Planning", "cancelled", true], ["Planning", "scheduled", false]]);
    const waiting = await jobs("series_id=$1 and status='pending'", [s.sid]);
    assert.deepEqual(waiting.map((j) => j.kind), ["occurrence", "occurrence"]);
    const actions = await Promise.all(waiting.map(async (j) => (await payload(j.id)).action));
    assert.deepEqual(actions.sort(), ["cancel_instance", "update_instance"]);
  });
  test("changing the whole series never brings a cancelled occurrence back", async () => {
    const s = await series({ freq: "daily", interval: 1, count: 3 });
    await deliver(s.id);
    await f.rows(f.u.pm, "select cancel_meeting($1,'this')", [s.rows[1].id]);
    await schedule(f.u.pm, { title: "New name" }, [f.u.dev], [], null, s.id, "series");
    assert.deepEqual((await occurrences(s.sid)).map((r) => [r.title, r.status]), [["New name", "scheduled"], ["Planning", "cancelled"], ["New name", "scheduled"]]);
    await schedule(f.u.pm, { title: "New name", start_time: "11:00" }, [f.u.dev], [], null, s.id, "series");
    const rows = await occurrences(s.sid);
    assert.deepEqual(rows.map((r) => [r.local.slice(11), r.status]), [["11:00", "scheduled"], ["10:00", "cancelled"], ["11:00", "scheduled"]]);
    assert.ok((await jobs("series_id=$1 and kind='occurrence' and status='pending'", [s.sid])).length === 1, "the cancellation is sent again");
  });
  test("occurrence changes wait for the series, which shares one link", async () => {
    const s = await series({ freq: "daily", interval: 1, count: 3 });
    await f.rows(f.u.pm, "select cancel_meeting($1,'this')", [s.rows[1].id]);
    const first = await claim(s.id);
    assert.deepEqual(first.map((j) => j.kind), ["series"]);
    await finish(first[0] as never, { outcome: "done", in_google: true, meet_url: "https://meet.google.com/ser-ies-url" });
    assert.ok((await occurrences(s.sid)).every((r) => r.meeting_url === "https://meet.google.com/ser-ies-url"));
    assert.deepEqual((await claim(s.rows[1].id)).map((j) => j.kind), ["occurrence"]);
  });
  test("cancelling the whole series is explicit and keeps what already happened", async () => {
    const s = await series({ freq: "daily", interval: 1, count: 3 });
    await assert.rejects(f.rows(f.u.pm, "select cancel_meeting($1,'everything')", [s.id]), /this occurrence or the whole series/);
    await server("update meetings set starts_at = now() - interval '2 days', ends_at = now() - interval '2 days' + interval '1 hour', status='completed' where id=$1", [s.rows[0].id]);
    await f.rows(f.u.pm, "select cancel_meeting($1,'series')", [s.rows[1].id]);
    assert.deepEqual((await occurrences(s.sid)).map((r) => r.status), ["completed", "cancelled", "cancelled"]);
    const p = await payload((await jobs("series_id=$1 and kind='series'", [s.sid]))[0].id);
    assert.equal(p.action, "truncate");
    assert.match(p.recurrence, /;UNTIL=\d{8}T\d{6}Z$/);
    assert.ok(!p.recurrence.includes("COUNT"));
  });
});

describe("meeting requests", () => {
  const ask = async (by: string, data: object = {}) => (await f.one(by, "select request_meeting($1,$2,$3) id",
    [f.web, JSON.stringify({ title: "Walk through the bug", date: "2031-04-01", start_time: "12:00", duration_minutes: 30, timezone: "UTC", priority: "high", ...data }), [f.u.pm]])).id as string;
  const answer = (by: string, id: string, action: string, note = "", date: string | null = null, time: string | null = null) =>
    f.rows(by, "select answer_meeting_request($1,$2,$3,$4,$5)", [id, action, note, date, time]);
  const row = async (id: string) => (await server("select * from meeting_requests where id=$1", [id]))[0];

  test("developers and QA ask; others schedule instead", async () => {
    for (const who of [f.u.dev, f.u.qa]) await ask(who);
    for (const who of [f.u.client, f.u.rival, f.u.clientB]) await f.denied(ask(who));
  });
  test("managers and admins are told and may see it; nothing reaches Google", async () => {
    const before = (await server("select count(*)::int n from meeting_sync"))[0].n;
    const id = await ask(f.u.dev);
    for (const who of [f.u.dev, f.u.pm, f.u.admin, f.u.owner]) assert.equal(await f.count(who, "meeting_requests", "id=$1", [id]), 1);
    for (const who of [f.u.qa, f.u.client, f.u.rival]) assert.equal(await f.count(who, "meeting_requests", "id=$1", [id]), 0);
    assert.equal((await server("select count(*)::int n from notifications where user_id=$1 and type='meeting_request' and link like $2", [f.u.pm, `%${id}`]))[0].n, 1);
    assert.equal((await server("select count(*)::int n from meeting_sync"))[0].n, before);
  });
  test("propose, accept, reject with a reason", async () => {
    const id = await ask(f.u.dev);
    for (const who of [f.u.dev, f.u.qa, f.u.client]) await f.denied(answer(who, id, "reject", "no"));
    await assert.rejects(answer(f.u.pm, id, "reject"), /Say why/);
    await answer(f.u.pm, id, "propose", "Busy then", "2031-04-02", "14:00");
    await f.denied(answer(f.u.pm, id, "accept"));
    await answer(f.u.dev, id, "accept");
    assert.deepEqual([(await row(id)).status, (await row(id)).preferred_time], ["pending", "14:00:00"]);
    await answer(f.u.pm, id, "reject", "Not needed");
    await assert.rejects(answer(f.u.pm, id, "propose", "", "2031-05-01", "10:00"), /closed/);
  });
  test("scheduling an approved request closes it and cannot be done by the requester", async () => {
    const id = await ask(f.u.qa);
    await f.denied(schedule(f.u.qa, { request_id: id }));
    await f.denied(schedule(f.u.client, { request_id: id }));
    assert.equal((await row(id)).status, "pending");
    const made = await schedule(f.u.pm, { request_id: id }, [f.u.qa]);
    assert.deepEqual([(await row(id)).status, (await row(id)).meeting_id], ["scheduled", made]);
    await f.denied(schedule(f.u.pm, { request_id: id }));
  });
});
