import { AccessDenied } from "@/components/access-denied";
import clsx from "clsx";
import { ChevronRight, ScrollText } from "lucide-react";
import Link from "next/link";
import { Avatar, Badge, Button, buttonClass, Card, Empty, PageHeader } from "@/components/ui";
import { applyAuditFilters, AUDIT_ACTIONS, AUDIT_ENTITIES, parseAuditFilters } from "@/lib/audit";
import { getWorkspace, unwrap } from "@/lib/data";
import { safeZone } from "@/lib/format";
import { can, canp, canVisit } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { AuditEntry } from "@/lib/types";

export const metadata = { title: "Security history" };

const PAGE = 50;
const words = (v: string) => v.replace(/[._]/g, " ");
const show = (v: unknown) => (v === undefined || v === null || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));

/** Previous and new values side by side, field by field, with differences marked. */
function Changes({ before, after }: { before: Record<string, unknown> | null; after: Record<string, unknown> | null }) {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].sort();
  if (!keys.length) return <p className="text-xs text-faint">No field values recorded for this event.</p>;
  return (
    <div className="max-h-80 overflow-auto rounded-md border border-line">
      <table className="table">
        <thead><tr><th>Field</th><th>Previous</th><th>New</th></tr></thead>
        <tbody>{keys.map((k) => {
          const changed = JSON.stringify(before?.[k]) !== JSON.stringify(after?.[k]);
          return (
            <tr key={k}>
              <td className="!h-auto align-top font-mono text-xs whitespace-nowrap">{k}{changed && <span className="sr-only"> (changed)</span>}</td>
              <td className={clsx("!h-auto w-1/2 min-w-40 align-top text-xs break-all", changed && before?.[k] !== undefined && "bg-danger-soft")}>{show(before?.[k])}</td>
              <td className={clsx("!h-auto w-1/2 min-w-40 align-top text-xs break-all", changed && after?.[k] !== undefined && "bg-success-soft")}>{show(after?.[k])}</td>
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}

export default async function Audit({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { workspaceId } = await params;
  const query = await searchParams;
  const ctx = await getWorkspace(workspaceId);
  if (!canVisit(ctx, "audit")) return <AccessDenied workspaceId={workspaceId} what="the security history" />;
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
  const actor = (e: AuditEntry) => e.actor_label.replace(/ <.*>$/, "");

  const select = (name: string, label: string, value: string | undefined, options: { value: string; label: string }[], all = true) => (
    <label className="flex flex-col gap-1 text-xs text-muted">{label}
      <select name={name} defaultValue={value ?? ""} className="control !w-40">{all && <option value="">All</option>}{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
    </label>
  );

  return (
    <>
      <PageHeader title="Security history" description="Who did what, to which record, and when. Written by the database and append-only."
        actions={<><a className={buttonClass()} href={exportHref("csv")}>Export CSV</a><a className={buttonClass()} href={exportHref("json")}>Export JSON</a></>} />
      <form className="card mb-4 flex flex-wrap items-end gap-3 p-3" method="get" key={search.toString()}>
        {select("actor", "User", filters.actor, ctx.members.map((m) => ({ value: m.user_id, label: m.name })))}
        {select("action", "Action", filters.action, AUDIT_ACTIONS.map((a) => ({ value: a, label: words(a) })))}
        {select("type", "Record type", filters.type, AUDIT_ENTITIES.map((a) => ({ value: a, label: words(a) })))}
        {select("project", "Project", filters.project, projects.map((p) => ({ value: p.id, label: p.name })), whole)}
        <label className="flex flex-col gap-1 text-xs text-muted">From<input type="date" name="from" defaultValue={filters.from ?? ""} className="control" /></label>
        <label className="flex flex-col gap-1 text-xs text-muted">To<input type="date" name="to" defaultValue={filters.to ?? ""} className="control" /></label>
        <Button type="submit" variant="primary">Apply</Button>
        <Link href={`/w/${workspaceId}/audit`} className={buttonClass("ghost")}>Clear</Link>
      </form>
      <Card flush title={`${total} ${total === 1 ? "entry" : "entries"}`}>
        {entries.length === 0 ? <Empty icon={ScrollText} title="No entries match" hint="Try a wider date range or fewer filters." /> : (
          <ul className="divide-y divide-line">
            {entries.map((e) => (
              <li key={e.id}>
                <details className="group">
                  <summary className="flex list-none flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2 text-[13px] hover:bg-hover [&::-webkit-details-marker]:hidden">
                    <ChevronRight size={14} aria-hidden className="shrink-0 text-faint transition-transform group-open:rotate-90" />
                    <span className="w-40 shrink-0 text-xs tabular-nums text-muted">{when.format(new Date(e.created_at))}</span>
                    <span className="flex min-w-0 flex-1 basis-48 items-center gap-2"><Avatar name={actor(e)} size={20} /><span className="truncate"><span className="font-medium">{actor(e)}</span> <span className="text-muted">· {e.metadata.label ?? words(e.entity_type)}</span></span></span>
                    <Badge tone={/deleted|purged|removed|revoked/.test(e.action) ? "danger" : /created|added|uploaded|restored/.test(e.action) ? "success" : "neutral"}>{words(e.action)}</Badge>
                  </summary>
                  <div className="space-y-3 border-t border-line bg-surface-2 px-4 py-3">
                    <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
                      <div><dt className="inline text-muted">Actor: </dt><dd className="inline break-all">{e.actor_label}</dd></div>
                      <div><dt className="inline text-muted">Project: </dt><dd className="inline">{ctx.projects.find((p) => p.id === e.project_id)?.name ?? (e.project_id ? "Not available" : "—")}</dd></div>
                      <div><dt className="inline text-muted">Record: </dt><dd className="inline font-mono break-all">{e.entity_type} {e.entity_id}</dd></div>
                      <div><dt className="inline text-muted">Request: </dt><dd className="inline font-mono break-all">{e.request_id}</dd></div>
                    </dl>
                    <div className="rounded-md bg-surface"><Changes before={e.old_values} after={e.new_values} /></div>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-center justify-between border-t border-line px-4 py-2 text-xs text-muted">
          <span>Page {Math.min(page, pages)} of {pages}</span>
          <span className="flex gap-2">
            {page > 1 && <Link className={buttonClass("secondary", true)} href={link(page - 1)}>Newer</Link>}
            {page < pages && <Link className={buttonClass("secondary", true)} href={link(page + 1)}>Older</Link>}
          </span>
        </div>
      </Card>
    </>
  );
}
