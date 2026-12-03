import { NextResponse, type NextRequest } from "next/server";
import { applyAuditFilters, parseAuditFilters } from "@/lib/audit";
import { toCsv } from "@/lib/csv";
import { isUuid } from "@/lib/ids";
import { createClient, getUser } from "@/lib/supabase/server";

const LIMIT = 20_000;

export async function GET(request: NextRequest) {
  const params = Object.fromEntries(request.nextUrl.searchParams) as Record<string, string>;
  const user = await getUser();
  if (!user || !isUuid(params.workspace)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const filters = parseAuditFilters(params);
  const db = await createClient();
  // Refuses (and records the attempt only when allowed) before any row is read.
  const allowed = await db.rpc("record_audit_export", { p_workspace: params.workspace, p_project: filters.project ?? null, p_filters: filters });
  if (allowed.error) return NextResponse.json({ error: allowed.error.message }, { status: 403 });
  const { data: profile } = await db.from("profiles").select("timezone").eq("id", user.id).single();
  const rows: Record<string, unknown>[] = [];
  while (rows.length < LIMIT) {
    const page = await applyAuditFilters(db.from("audit_logs").select("*"), params.workspace, filters, profile?.timezone ?? "UTC")
      .order("created_at", { ascending: false }).order("id").range(rows.length, rows.length + 999);
    if (page.error) return NextResponse.json({ error: page.error.message }, { status: 500 });
    if (!page.data.length) break;
    rows.push(...page.data);
  }
  const json = params.format === "json";
  return new NextResponse(json ? JSON.stringify(rows, null, 2) : toCsv(rows), {
    headers: {
      "content-type": json ? "application/json" : "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="audit-log.${json ? "json" : "csv"}"`,
      "cache-control": "no-store",
      ...(rows.length >= LIMIT ? { "x-truncated": "true" } : {}),
    },
  });
}
