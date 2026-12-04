import { AccessDenied } from "@/components/access-denied";
import Link from "next/link";
import { ActivityList } from "@/components/features/discussion";
import { Button, buttonClass, Card, PageHeader } from "@/components/ui";
import { getWorkspace, unwrap } from "@/lib/data";
import { addDays, safeZone, zonedToUtc } from "@/lib/format";
import { isUuid } from "@/lib/ids";
import { canVisit } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { Activity } from "@/lib/types";

export const metadata = { title: "Activity" };

const PAGE = 40;
const TYPES = [["task", "Tasks"], ["bug", "Bugs"], ["sprint", "Sprints"], ["project", "Projects"], ["meeting", "Meetings"], ["member", "Members"], ["workspace", "Workspace"]];
const date = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : "");

export default async function ActivityPage({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { workspaceId } = await params;
  const query = await searchParams;
  const ctx = await getWorkspace(workspaceId);
  if (!canVisit(ctx, "activity")) return <AccessDenied workspaceId={workspaceId} what="the activity log" />;
  const zone = safeZone(ctx.profile.timezone);
  const filters = {
    actor: isUuid(query.actor) ? query.actor : "", project: isUuid(query.project) ? query.project : "",
    type: TYPES.some(([v]) => v === query.type) ? query.type! : "", from: date(query.from), to: date(query.to),
    q: (query.q ?? "").trim().slice(0, 100),
  };
  const page = Math.max(1, Math.min(10_000, Number.parseInt(query.page ?? "1", 10) || 1));
  const db = await createClient();
  let request = db.from("activity_logs").select("*", { count: "exact" }).eq("workspace_id", workspaceId);
  if (filters.actor) request = request.eq("actor_id", filters.actor);
  if (filters.project) request = request.eq("project_id", filters.project);
  if (filters.type) request = request.eq("entity_type", filters.type);
  if (filters.from) request = request.gte("created_at", zonedToUtc(filters.from, "00:00", zone));
  if (filters.to) request = request.lt("created_at", zonedToUtc(addDays(filters.to, 1), "00:00", zone));
  if (filters.q) request = request.ilike("summary", `%${filters.q.replace(/[%_\\]/g, "\\$&")}%`);
  const result = await request.order("created_at", { ascending: false }).order("id").range((page - 1) * PAGE, page * PAGE - 1);
  const items = unwrap<Activity[]>(result);
  const total = result.count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const link = (n: number) => `/w/${workspaceId}/activity?${new URLSearchParams([...Object.entries(filters).filter((e): e is [string, string] => !!e[1]), ["page", String(n)]])}`;
  const select = (name: string, label: string, value: string | undefined, options: string[][]) => (
    <label className="flex flex-col gap-1 text-xs text-muted">{label}
      <select name={name} defaultValue={value ?? ""} className="control !w-40"><option value="">All</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
    </label>
  );
  return (
    <>
      <PageHeader title="Activity" description="What changed in the projects you can access." />
      <form className="card mb-4 flex flex-wrap items-end gap-3 p-3" method="get">
        <label className="flex flex-col gap-1 text-xs text-muted">Search<input type="search" name="q" defaultValue={filters.q} placeholder="Words in the description" className="control !w-52" /></label>
        {select("actor", "Person", filters.actor, ctx.members.map((m) => [m.user_id, m.name]))}
        {select("type", "Record type", filters.type, TYPES)}
        {select("project", "Project", filters.project, ctx.projects.map((p) => [p.id, p.name]))}
        <label className="flex flex-col gap-1 text-xs text-muted">From<input type="date" name="from" defaultValue={filters.from} className="control" /></label>
        <label className="flex flex-col gap-1 text-xs text-muted">To<input type="date" name="to" defaultValue={filters.to} className="control" /></label>
        <Button type="submit" variant="primary">Apply</Button>
        <Link href={`/w/${workspaceId}/activity`} className={buttonClass("ghost")}>Clear</Link>
      </form>
      <Card flush title={`${total} ${total === 1 ? "event" : "events"}`}>
        <ActivityList items={items} empty="No activity matches" />
        <div className="flex items-center justify-between border-t border-line px-4 py-2 text-xs text-muted">
          <span>Page {Math.min(page, pages)} of {pages}</span>
          <span className="flex gap-2">{page > 1 && <Link className={buttonClass("secondary", true)} href={link(page - 1)}>Newer</Link>}{page < pages && <Link className={buttonClass("secondary", true)} href={link(page + 1)}>Older</Link>}</span>
        </div>
      </Card>
    </>
  );
}
