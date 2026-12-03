import Link from "next/link";
import { redirect } from "next/navigation";
import { Badge, Button, buttonClass, Card, Empty, PageHeader } from "@/components/ui";
import { applyAuditFilters, AUDIT_ACTIONS, AUDIT_ENTITIES, parseAuditFilters } from "@/lib/audit";
import { getWorkspace, unwrap } from "@/lib/data";
import { fmtDate, safeZone } from "@/lib/format";
import { can, canp, canSeeAudit } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { AuditEntry } from "@/lib/types";

export const metadata = { title: "Audit Logs" };

const PAGE = 50;
const words = (v: string) => v.replace(/[._]/g, " ");

function Values({ title, values }: { title: string; values: Record<string, unknown> | null }) {
  return (
    <div className="min-w-0">
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">{title}</p>
      <pre className="max-h-64 overflow-auto rounded-lg bg-surface-2 p-2 text-xs whitespace-pre-wrap break-all">{values && Object.keys(values).length ? JSON.stringify(values, null, 2) : "—"}</pre>
    </div>
  );
}

export default async function Audit({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { workspaceId } = await params;
  const query = await searchParams;
  const ctx = await getWorkspace(workspaceId);
  if (!canSeeAudit(ctx)) redirect(`/w/${workspaceId}/overview`);
  const whole = can(ctx, "audit.view");
  const projects = whole ? ctx.projects : ctx.projects.filter((p) => canp(ctx, p.id, "audit.view_project"));
  const filters = parseAuditFilters(query);
  // Without workspace-wide access, entries are always looked at one managed project at a time.
  if (!whole && !projects.some((p) => p.id === filters.project)) filters.project = projects[0]?.id;
  const page = Math.max(1, Math.min(10_000, Number.parseInt(query.page ?? "1", 10) || 1));
  const zone = safeZone(ctx.profile.timezone);
  const db = await createClient();
  const result = await applyAuditFilters(db.from("audit_logs").select("*", { count: "exact" }), workspaceId, filters, zone)
    .order("created_at", { ascending: false }).order("id").range((page - 1) * PAGE, page * PAGE - 1);
  const entries = unwrap<AuditEntry[]>(result);
  const total = result.count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const search = new URLSearchParams(Object.entries(filters).filter((e): e is [string, string] => !!e[1]));
  const link = (n: number) => `/w/${workspaceId}/audit?${new URLSearchParams([...search, ["page", String(n)]])}`;
  const exportHref = (format: string) => `/api/audit/export?${new URLSearchParams([...search, ["workspace", workspaceId], ["format", format]])}`;
  const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "medium", timeZone: zone });

  const select = (name: string, label: string, value: string | undefined, options: { value: string; label: string }[], all = true) => (
    <label className="flex flex-col text-xs font-medium text-muted">{label}
      <select name={name} defaultValue={value ?? ""} className="control mt-1 !w-48">{all && <option value="">All</option>}{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
    </label>
  );

  return (
    <>
      <PageHeader title="Audit Logs" description="Who did what, to which record, and when. Written by the database and append-only."
        actions={<><a className={buttonClass()} href={exportHref("csv")}>Export CSV</a><a className={buttonClass()} href={exportHref("json")}>Export JSON</a></>} />
      <form className="card mb-4 flex flex-wrap items-end gap-3 p-3" method="get">
        {select("actor", "User", filters.actor, ctx.members.map((m) => ({ value: m.user_id, label: m.name })))}
        {select("action", "Action", filters.action, AUDIT_ACTIONS.map((a) => ({ value: a, label: words(a) })))}
        {select("type", "Record type", filters.type, AUDIT_ENTITIES.map((a) => ({ value: a, label: words(a) })))}
        {select("project", "Project", filters.project, projects.map((p) => ({ value: p.id, label: p.name })), whole)}
        <label className="flex flex-col text-xs font-medium text-muted">From<input type="date" name="from" defaultValue={filters.from ?? ""} className="control mt-1" /></label>
        <label className="flex flex-col text-xs font-medium text-muted">To<input type="date" name="to" defaultValue={filters.to ?? ""} className="control mt-1" /></label>
        <Button type="submit" variant="primary">Apply</Button>
        <Link href={`/w/${workspaceId}/audit`} className={buttonClass("ghost")}>Clear</Link>
      </form>
      <Card flush title={`${total} ${total === 1 ? "entry" : "entries"}`}>
        {entries.length === 0 ? <Empty title="No entries match" hint="Try a wider date range or fewer filters." /> : (
          <ul className="divide-y divide-line">
            {entries.map((e) => (
              <li key={e.id}>
                <details className="group">
                  <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm hover:bg-surface-2">
                    <span className="w-44 shrink-0 text-xs tabular-nums text-muted">{when.format(new Date(e.created_at))}</span>
                    <span className="min-w-0 flex-1 truncate"><span className="font-medium">{e.actor_label.replace(/ <.*>$/, "")}</span> · {e.metadata.label ?? words(e.entity_type)}</span>
                    <Badge tone={/deleted|purged|removed|revoked/.test(e.action) ? "danger" : /created|added|uploaded|restored/.test(e.action) ? "success" : "neutral"}>{words(e.action)}</Badge>
                  </summary>
                  <div className="space-y-3 border-t border-line px-4 py-3">
                    <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
                      <div><dt className="inline text-muted">Actor: </dt><dd className="inline break-all">{e.actor_label}</dd></div>
                      <div><dt className="inline text-muted">Project: </dt><dd className="inline">{ctx.projects.find((p) => p.id === e.project_id)?.name ?? (e.project_id ? "Not available" : "—")}</dd></div>
                      <div><dt className="inline text-muted">Record: </dt><dd className="inline font-mono break-all">{e.entity_type} {e.entity_id}</dd></div>
                      <div><dt className="inline text-muted">Request: </dt><dd className="inline font-mono break-all">{e.request_id}</dd></div>
                    </dl>
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2"><Values title="Previous values" values={e.old_values} /><Values title="New values" values={e.new_values} /></div>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-sm">
          <span className="text-muted">Page {Math.min(page, pages)} of {pages}{filters.from ? ` · from ${fmtDate(filters.from)}` : ""}</span>
          <span className="flex gap-2">
            {page > 1 && <Link className={buttonClass("secondary", true)} href={link(page - 1)}>Newer</Link>}
            {page < pages && <Link className={buttonClass("secondary", true)} href={link(page + 1)}>Older</Link>}
          </span>
        </div>
      </Card>
    </>
  );
}
