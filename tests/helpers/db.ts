import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

/**
 * Boots an in-process Postgres with a minimal stand-in for the parts of Supabase the
 * migrations depend on (roles, auth.users, auth.uid(), storage tables), then applies
 * the real migration files unchanged.
 */
const SUPABASE_SHIM = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

create schema auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(), email text,
  raw_user_meta_data jsonb not null default '{}', email_confirmed_at timestamptz,
  confirmation_sent_at timestamptz, invited_at timestamptz, email_change_sent_at timestamptz);
create function auth.uid() returns uuid language sql stable
  as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;

create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (
  id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets, name text, owner_id text, metadata jsonb,
  unique (bucket_id, name));
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated, service_role;
grant select, insert, update, delete on storage.objects to anon, authenticated, service_role;
`;

export const MIGRATIONS_DIR = join(import.meta.dirname, "../../supabase/migrations");

/** Applies migrations whose file name sorts within [from, before). */
export async function migrate(db: PGlite, from = "", before = "~") {
  for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql") && f >= from && f < before).sort()) {
    try {
      await db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
    } catch (e) {
      throw new Error(`Migration ${file} failed: ${(e as Error).message}`);
    }
  }
}

/** What the operator does once, outside the application, so someone can start a workspace. */
export const allowWorkspaces = (db: PGlite, user: string) =>
  db.query("insert into public.workspace_creators (user_id) values ($1) on conflict do nothing", [user]);

export async function createDb(before?: string) {
  const db = new PGlite();
  await db.exec(SUPABASE_SHIM);
  await migrate(db, "", before);
  return db;
}

// Rows come straight from arbitrary test queries, so their shape cannot be known here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

/** Run SQL exactly as the REST API would for a signed-in user (or anon when uid is null). */
export async function as<T extends Row = Row>(db: PGlite, uid: string | null, sql: string, params: unknown[] = []): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [uid ?? ""]);
    await tx.exec(`set local role ${uid ? "authenticated" : "anon"}`);
    return (await tx.query<T>(sql, params)).rows;
  });
}

export async function createUser(db: PGlite, email: string, name = email.split("@")[0], id?: string) {
  const { rows } = await db.query<{ id: string }>(
    // Like a normal sign-up: a confirmation message was sent and its link opened.
    `insert into auth.users (id, email, raw_user_meta_data, confirmation_sent_at, email_confirmed_at)
     values (coalesce($1::uuid, gen_random_uuid()), $2, jsonb_build_object('full_name', $3::text), now(), now()) returning id`,
    [id ?? null, email, name]);
  return rows[0].id;
}

/** Service-role style insert (RLS bypassed, no signed-in user). */
export async function insertRows(db: PGlite, table: string, rows: Row[]) {
  for (const row of rows) {
    const cols = Object.keys(row);
    const values = cols.map((c) => {
      const v = row[c];
      if (c === "report" && v !== null) return JSON.stringify(v);
      return v;
    });
    await db.query(
      `insert into public.${table} (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")})`, values);
  }
}
