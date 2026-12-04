/** A small stand-in for Google's OAuth and Calendar endpoints on this computer. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { PGlite } from "@electric-sql/pglite";
import type { GoogleEvent } from "../../src/lib/google/calendar";

export type Call = { method: string; path: string; query: URLSearchParams; body: GoogleEvent | undefined };

export async function startGoogle(port = 0) {
  const events = new Map<string, GoogleEvent>();
  const calls: Call[] = [];
  const control = {
    /** How many reads a new conference stays "pending" for. */
    pending: 0,
    /** Statuses to answer the next calendar calls with, instead of doing them. */
    fail: [] as { status: number; reason?: string }[],
    /** Do the next write, then answer 500, as if the reply were lost. */
    loseReply: false,
    revoked: false,
    issued: 0,
  };
  const waiting = new Map<string, number>();
  const conference = (id: string, request: NonNullable<GoogleEvent["conferenceData"]>["createRequest"]) => {
    const ready = (waiting.get(id) ?? 0) <= 0;
    return { createRequest: { ...request!, status: { statusCode: ready ? "success" as const : "pending" as const } }, entryPoints: ready ? [{ entryPointType: "video", uri: `https://meet.google.com/${id.slice(0, 3)}-${id.slice(3, 7)}-${id.slice(7, 10)}` }] : undefined };
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url!, "http://127.0.0.1");
    let raw = "";
    req.on("data", (c) => (raw += c)).on("end", () => {
      const reply = (status: number, data?: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(data === undefined ? undefined : JSON.stringify(data)); };
      const error = (status: number, reason: string) => reply(status, { error: { errors: [{ reason }] } });
      if (url.pathname === "/auth") {
        // Consent is automatic here: straight back to the application with a code.
        res.writeHead(303, { location: `${url.searchParams.get("redirect_uri")}?code=test-code&state=${encodeURIComponent(url.searchParams.get("state")!)}` });
        return res.end();
      }
      if (url.pathname === "/token") {
        const form = new URLSearchParams(raw);
        if (control.revoked && form.get("grant_type") === "refresh_token") return reply(400, { error: "invalid_grant" });
        control.issued++;
        const claims = Buffer.from(JSON.stringify({ email: "central@gmail.com" })).toString("base64url");
        return reply(200, { access_token: `access-${control.issued}`, expires_in: 3600, scope: "openid email https://www.googleapis.com/auth/calendar.events.owned",
          ...(form.get("grant_type") === "authorization_code" ? { refresh_token: "refresh-secret", id_token: `x.${claims}.y` } : {}) });
      }
      if (url.pathname === "/revoke") return reply(200, {});
      const match = url.pathname.match(/^\/calendar\/v3\/calendars\/primary\/events(?:\/([^/]+))?(\/instances)?$/);
      if (!match) return error(404, "notFound");
      if (!/^Bearer access-\d+$/.test(req.headers.authorization ?? "")) return error(401, "authError");
      const id = match[1] ? decodeURIComponent(match[1]) : "";
      const body = raw ? (JSON.parse(raw) as GoogleEvent) : undefined;
      calls.push({ method: req.method!, path: url.pathname, query: url.searchParams, body });
      const failure = control.fail.shift();
      if (failure) return error(failure.status, failure.reason ?? "backendError");
      const done = (data: unknown, status = 200) => { if (control.loseReply && req.method !== "GET") { control.loseReply = false; return error(500, "backendError"); } return reply(status, data); };
      if (match[2]) {
        const start = url.searchParams.get("originalStart")!;
        const key = `${id}_${start.replace(/[-:]/g, "")}`;
        if (!events.has(id)) return error(404, "notFound");
        if (!events.has(key)) events.set(key, { id: key, status: "confirmed" });
        return reply(200, { items: [events.get(key)] });
      }
      if (req.method === "POST") {
        if (events.has(body!.id!)) return error(409, "duplicate");
        waiting.set(body!.id!, control.pending);
        const made = { ...body!, status: "confirmed", conferenceData: url.searchParams.get("conferenceDataVersion") === "1" && body!.conferenceData?.createRequest ? conference(body!.id!, body!.conferenceData.createRequest) : undefined };
        events.set(body!.id!, made);
        return done(made);
      }
      const current = events.get(id);
      if (!current) return error(404, "notFound");
      if (req.method === "GET") {
        if (current.conferenceData?.createRequest?.status?.statusCode === "pending") {
          waiting.set(id, (waiting.get(id) ?? 0) - 1);
          current.conferenceData = conference(id, current.conferenceData.createRequest);
        }
        return reply(200, current);
      }
      if (req.method === "DELETE") {
        if (current.status === "cancelled") return error(410, "deleted");
        current.status = "cancelled";
        return done(undefined, 204);
      }
      const next = { ...current, ...body, conferenceData: body!.conferenceData?.createRequest ? conference(id, body!.conferenceData.createRequest) : current.conferenceData };
      events.set(id, next);
      return done(next);
    });
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, events, calls, control, close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }) };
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
