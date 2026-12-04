import assert from "node:assert/strict";
import type { PGlite } from "@electric-sql/pglite";
import { allowWorkspaces, as, createDb, createUser } from "./db";

/** Two tenants with one person in every role, used by the platform security tests. */
export async function createFixture() {
  const db: PGlite = await createDb();
  const u: Record<string, string> = {};
  for (const k of ["owner", "admin", "pm", "dev", "dev2", "qa", "client", "rival", "nobody"]) u[k] = await createUser(db, `${k}@test.dev`);

  const rows = (uid: string | null, sql: string, params: unknown[] = []) => as(db, uid, sql, params);
  const one = async (uid: string | null, sql: string, params: unknown[] = []) => (await as(db, uid, sql, params))[0];
  const count = async (uid: string | null, table: string, where = "true", params: unknown[] = []) =>
    Number((await one(uid, `select count(*) n from ${table} where ${where}`, params)).n);
  const denied = (p: Promise<unknown>, pattern: RegExp = /permission|row-level security|Only|cannot|can only|archived|managed|access|at least one|not allowed/i) =>
    assert.rejects(p, pattern);

  async function join(key: string, ws: string, admin: string, role: string, projects: string[] = []) {
    const { r } = await one(admin, "select create_invitation($1,$2,$3,$4) r", [ws, `${key}@test.dev`, role, projects]);
    await rows(u[key], "select accept_invitation($1)", [r.token]);
  }
  const project = async (uid: string, ws: string, key: string, extra: object = {}) =>
    (await one(uid, "select create_project($1,$2) id", [ws, JSON.stringify({ name: `Project ${key}`, key, ...extra })])).id as string;

  await allowWorkspaces(db, u.owner);
  await allowWorkspaces(db, u.rival);
  const ws = (await one(u.owner, "select create_workspace('Acme Studio') id")).id as string;
  const rivalWs = (await one(u.rival, "select create_workspace('Rival Inc') id")).id as string;
  const web = await project(u.owner, ws, "WEB");
  const secret = await project(u.owner, ws, "SEC");
  const rivalProject = await project(u.rival, rivalWs, "RIV");
  await join("admin", ws, u.owner, "admin");
  for (const [k, role] of [["pm", "project_manager"], ["dev", "developer"], ["dev2", "developer"], ["qa", "qa"], ["client", "client"]]) {
    await join(k, ws, u.owner, role, [web]);
  }

  const task = async (uid: string, p = web, title = "A task") =>
    (await one(uid, "insert into tasks (project_id, title) values ($1,$2) returning id", [p, title])).id as string;
  const bug = async (uid: string, p = web, title = "A bug") =>
    (await one(uid, "insert into bugs (project_id, title) values ($1,$2) returning id", [p, title])).id as string;
  const meeting = async (uid: string, people: string[], p: string | null = web) =>
    (await one(uid, "select save_meeting(null,$1,$2,$3) id",
      [ws, JSON.stringify({ project_id: p ?? "", title: "Sync", starts_at: "2031-01-01T10:00:00Z", ends_at: "2031-01-01T11:00:00Z" }), people])).id as string;

  /** The same three steps the browser performs. */
  async function upload(uid: string, type: string, entity: string, name: string, opts: { visibility?: string; mime?: string; size?: number } = {}) {
    const { r } = await one(uid, "select begin_upload($1,$2,$3,$4,$5,$6) r", [type, entity, name, opts.mime ?? "text/plain", opts.size ?? 10, opts.visibility ?? null]);
    await rows(uid, "insert into storage.objects (bucket_id,name,owner_id,metadata) values ($1,$2,$3,$4)", [r.bucket, r.path, uid, JSON.stringify({ size: opts.size ?? 10 })]);
    await rows(uid, "select finalize_upload($1)", [r.id]);
    return r as { id: string; bucket: string; path: string };
  }
  /** Can the user obtain the stored bytes? (What a signed URL request checks.) */
  const canFetch = async (uid: string | null, file: { bucket: string; path: string }) =>
    uid !== null && (await count(uid, "storage.objects", "bucket_id=$1 and name=$2", [file.bucket, file.path])) === 1;

  return { db, u, ws, rivalWs, web, secret, rivalProject, rows, one, count, denied, join, project, task, bug, meeting, upload, canFetch };
}
export type Fixture = Awaited<ReturnType<typeof createFixture>>;
