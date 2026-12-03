import Link from "next/link";
import { NewProjectButton } from "@/components/dialogs/project-dialog";
import { Badge, Card, Empty, PageHeader, Progress, Status, Tabs } from "@/components/ui";
import { PROJECT_STATUSES } from "@/lib/constants";
import { getWorkspace, unwrap } from "@/lib/data";
import { fmtDate, percent, todayIn } from "@/lib/format";
import { can, isClient } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { ProgressRow } from "@/lib/types";

export const metadata = { title: "Projects" };

export default async function Projects({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ view?: string }> }) {
  const { workspaceId } = await params;
  const { view = "current" } = await searchParams;
  const ctx = await getWorkspace(workspaceId);
  const db = await createClient();
  const progress = unwrap<ProgressRow[]>(await db.rpc("project_progress", { p_workspace: workspaceId }));
  const closed = ["completed", "archived"];
  const projects = ctx.projects.filter((p) => (view === "all" ? true : view === "closed" ? closed.includes(p.status) : !closed.includes(p.status)));
  const today = todayIn(ctx.profile.timezone);
  return (
    <>
      <PageHeader title="Projects" description={isClient(ctx) ? "Projects shared with you." : "Projects you can access in this workspace."} actions={<NewProjectButton />} />
      <Tabs active={view} items={[["current", "Current"], ["closed", "Completed & archived"], ["all", "All"]].map(([key, label]) => ({ key, label, href: `/w/${workspaceId}/projects?view=${key}` }))} />
      {projects.length === 0 ? (
        <Card><Empty title="No projects here" hint={can(ctx, "project.create") ? "Create a project and add your team." : "Ask a workspace admin to add you to a project."} action={<NewProjectButton />} /></Card>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {projects.map((p) => {
            const row = progress.find((r) => r.project_id === p.id);
            const late = p.deadline && p.deadline < today && !closed.includes(p.status);
            return (
              <Link key={p.id} href={`/w/${workspaceId}/projects/${p.id}`} className="card flex flex-col gap-3 p-4 hover:border-accent">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0"><p className="truncate font-semibold">{p.name}</p><p className="text-xs text-muted">{p.key}{p.client_name && ` · ${p.client_name}`}</p></div>
                  <span className="flex gap-1">{p.visibility === "workspace" && <Badge tone="info">Workspace-wide</Badge>}<Status options={PROJECT_STATUSES} value={p.status} /></span>
                </div>
                <p className="line-clamp-2 flex-1 text-sm text-muted">{p.description || "No description."}</p>
                <Progress value={percent(row?.done_tasks ?? 0, row?.total_tasks ?? 0)} label={`${p.name} completion`} />
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                  <span>{row ? `${row.done_tasks} of ${row.total_tasks} tasks done` : ""}</span>
                  {p.deadline && (late ? <Badge tone="danger">Due {fmtDate(p.deadline)}</Badge> : <span>Due {fmtDate(p.deadline)}</span>)}
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}
