/** A small stand-in for Zoom's token and meeting endpoints on this computer. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { PGlite } from "@electric-sql/pglite";
import type { MeetingBody } from "../../src/lib/zoom/api";

export type Call = { method: string; path: string; query: URLSearchParams; body: MeetingBody | undefined };

export async function startZoom(port = 0, credentials = { accountId: "acct", clientId: "client", clientSecret: "secret" }) {
  const meetings = new Map<string, MeetingBody>();
  const calls: Call[] = [];
  const control = {
    /** Statuses to answer the next API calls with, instead of doing them. */
    fail: [] as { status: number; code?: number }[],
    /** The credentials stop working. */
    revoked: false,
    /** Tokens numbered up to this one are no longer accepted. */
    expired: 0,
    issued: 0,
  };
  let next = 8_000_000_000;

  const server = createServer((req, res) => {
    const url = new URL(req.url!, "http://127.0.0.1");
    let raw = "";
    req.on("data", (c) => (raw += c)).on("end", () => {
      const reply = (status: number, data?: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(data === undefined ? undefined : JSON.stringify(data)); };
      const error = (status: number, code: number) => reply(status, { code, message: "refused for secret.host@gmail.com" });
      if (url.pathname === "/oauth/token") {
        const form = new URLSearchParams(raw);
        const basic = `Basic ${Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString("base64")}`;
        if (control.revoked || req.headers.authorization !== basic || form.get("account_id") !== credentials.accountId || form.get("grant_type") !== "account_credentials") return reply(400, { error: "invalid_client" });
        return reply(200, { access_token: `access-${++control.issued}`, expires_in: 3599, token_type: "bearer" });
      }
      const token = Number(req.headers.authorization?.match(/^Bearer access-(\d+)$/)?.[1] ?? 0);
      if (!token || token <= control.expired || control.revoked) return error(401, 124);
      const body = raw ? (JSON.parse(raw) as MeetingBody) : undefined;
      calls.push({ method: req.method!, path: url.pathname, query: url.searchParams, body });
      const failure = control.fail.shift();
      if (failure) return error(failure.status, failure.code ?? 0);
      if (req.method === "GET" && url.pathname === "/v2/users/me") return reply(200, { email: "host@gmail.com" });
      if (req.method === "POST" && /^\/v2\/users\/[^/]+\/meetings$/.test(url.pathname)) {
        const id = ++next;
        meetings.set(String(id), body!);
        return reply(201, { id, join_url: `https://us05web.zoom.us/j/${id}?pwd=stand-in` });
      }
      const id = url.pathname.match(/^\/v2\/meetings\/([^/]+)$/)?.[1];
      if (!id || !meetings.has(id)) return error(404, 3001);
      if (req.method === "PATCH") meetings.set(id, { ...meetings.get(id)!, ...body! });
      else if (req.method === "DELETE") meetings.delete(id);
      else return error(404, 0);
      res.writeHead(204);
      return res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, meetings, calls, control, credentials, close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }) };
}

/** The few secret-key client calls the worker makes, run directly against the test database. */
export function serviceClient(db: PGlite) {
  const run = async (sql: string, params: unknown[]) => db.transaction(async (tx) => { await tx.exec("set local role service_role"); return (await tx.query<Record<string, unknown>>(sql, params)).rows; });
  const arg = (v: unknown) => (v !== null && typeof v === "object" && !Array.isArray(v) ? JSON.stringify(v) : v);
  return {
    async rpc(name: string, args: Record<string, unknown>) {
      const keys = Object.keys(args);
      try {
        const rows = await run(`select * from public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")})`, keys.map((k) => arg(args[k])));
        const scalar = rows.length === 1 && Object.keys(rows[0]).length === 1 && name in rows[0];
        return { data: scalar ? rows[0][name] : rows, error: null };
      } catch (e) { return { data: null, error: { message: (e as Error).message } }; }
    },
    from(table: string) {
      return {
        select: (columns: string) => ({ maybeSingle: async () => ({ data: (await run(`select ${columns} from public.${table} limit 1`, []))[0] ?? null, error: null }) }),
        update: (change: Record<string, unknown>) => ({ eq: async (column: string, value: unknown) => {
          const keys = Object.keys(change);
          await run(`update public.${table} set ${keys.map((k, i) => `${k} = $${i + 1}`).join(", ")} where ${column} = $${keys.length + 1}`, [...keys.map((k) => change[k]), value]);
          return { error: null };
        } }),
      };
    },
  } as never;
}
