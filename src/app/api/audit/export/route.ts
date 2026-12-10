import { NextResponse, type NextRequest } from "next/server";
import { applyAuditFilters, parseAuditFilters } from "@/lib/audit";
import { isUuid } from "@/lib/ids";
import { rowStream } from "@/lib/row-stream";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;

const LIMIT = 20_000;
const PAGE = 1000;

export async function GET(request: NextRequest) {
  const params = Object.fromEntries(request.nextUrl.searchParams) as Record<string, string>;
  const db = await createClient();
  // The security history is worth a trip: a session ended elsewhere cannot download it.
  const user = (await db.auth.getUser()).data.user;
  if (!user || !isUuid(params.workspace)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const filters = parseAuditFilters(params);
  // Refuses (and records the attempt only when allowed) before any row is read.
  const allowed = await db.rpc("record_audit_export", { p_workspace: params.workspace, p_project: filters.project ?? null, p_filters: filters });
  if (allowed.error) return NextResponse.json({ error: allowed.error.message }, { status: 403 });
  const { data: profile } = await db.from("profiles").select("timezone").eq("id", user.id).single();
  const read = (from: number) => applyAuditFilters(db.from("audit_logs").select("*", from ? undefined : { count: "exact" }), params.workspace, filters, profile?.timezone ?? "UTC")
    .order("created_at", { ascending: false }).order("id").range(from, from + PAGE - 1);
  const first = await read(0);
  if (first.error) {
    console.error(JSON.stringify({ event: "audit_export.failed", code: first.error.code }));
    return NextResponse.json({ error: "The security history could not be read. Try again." }, { status: 500 });
  }
  const json = params.format === "json";
  const body = rowStream(first.data, async (from) => {
    const page = await read(from);
    // The status line has gone out already; failing the stream makes the download visibly incomplete.
    if (page.error) throw new Error(page.error.message);
    return page.data;
  }, json ? "json" : "csv", LIMIT, PAGE);
  return new NextResponse(body, {
    headers: {
      "content-type": json ? "application/json" : "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="audit-log.${json ? "json" : "csv"}"`,
      "cache-control": "no-store",
      ...((first.count ?? 0) > LIMIT ? { "x-truncated": "true" } : {}),
    },
  });
}
