/** Just enough of the Supabase client for server code under test, running as one identity on PGlite. */
import type { PGlite } from "@electric-sql/pglite";
import type { SupabaseClient } from "@supabase/supabase-js";
import { as } from "./db";

type Result = { data: unknown; error: { message: string } | null };

/** `uid` null means the server's own secret-key client. */
export function pgClient(db: PGlite, uid: string | null): SupabaseClient {
  const query = async (sql: string, params: unknown[]) => (uid ? as(db, uid, sql, params) : (await db.query<Record<string, unknown>>(sql, params)).rows);
  const settle = async (work: () => Promise<unknown>): Promise<Result> => {
    try { return { data: await work(), error: null }; } catch (e) { return { data: null, error: { message: (e as Error).message } }; }
  };
  const rpc = (name: string, args: Record<string, unknown> = {}) => settle(async () => {
    const keys = Object.keys(args);
    const rows = await query(`select * from public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")})`, keys.map((k) => args[k]));
    return rows.length === 1 && Object.keys(rows[0]).join() === name ? rows[0][name] : rows;
  });
  const from = (table: string) => {
    const params: unknown[] = [], where: string[] = [], order: string[] = [];
    let columns = "*", limit = "", single = false;
    const add = (clause: (n: number) => string, value: unknown) => { params.push(value); where.push(clause(params.length)); return builder; };
    const builder = {
      select(c: string) { columns = c; return builder; },
      eq: (c: string, v: unknown) => add((n) => `${c} = $${n}`, v),
      in: (c: string, v: unknown[]) => add((n) => `${c} = any($${n})`, v),
      is(c: string, v: null) { where.push(`${c} is ${v}`); return builder; },
      order(c: string, o?: { ascending?: boolean }) { order.push(`${c} ${o?.ascending === false ? "desc" : "asc"}`); return builder; },
      limit(n: number) { limit = ` limit ${n}`; return builder; },
      maybeSingle() { single = true; return builder; },
      update: (change: Record<string, unknown>) => ({ eq: (c: string, v: unknown) => settle(async () => {
        const keys = Object.keys(change);
        await query(`update public.${table} set ${keys.map((k, i) => `${k} = $${i + 1}`).join(", ")} where ${c} = $${keys.length + 1}`, [...keys.map((k) => change[k]), v]);
        return null;
      }) }),
      then<A, B>(ok?: (r: Result) => A, bad?: (e: unknown) => B) {
        // The one embedded relation the server code asks for.
        const wanted = columns.replace("projects(name)", `(select json_build_object('name', p.name) from public.projects p where p.id = ${table}.project_id) as projects`);
        const sql = `select ${wanted} from public.${table}${where.length ? ` where ${where.join(" and ")}` : ""}${order.length ? ` order by ${order.join(", ")}` : ""}${limit}`;
        return settle(async () => { const rows = await query(sql, params); return single ? rows[0] ?? null : rows; }).then(ok, bad);
      },
    };
    return builder;
  };
  return { rpc, from } as unknown as SupabaseClient;
}
