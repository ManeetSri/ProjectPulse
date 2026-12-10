import { NewProjectButton } from "@/components/dialogs/project-dialog";
import { ProjectDirectory } from "@/components/features/projects";
import { Card, PageHeader, rowLink, Status } from "@/components/ui";
import { PROJECT_STATUSES } from "@/lib/constants";
import Link from "next/link";
import { fetchAll, unwrap, withWorkspace } from "@/lib/data";
import { todayIn } from "@/lib/format";
import { isClient } from "@/lib/permissions";
import { projectRows } from "@/lib/project-rows";
import { createClient } from "@/lib/supabase/server";
import type { Bug, ProgressRow, Task } from "@/lib/types";

export const metadata = { title: "Projects" };

export default async function Projects({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const db = await createClient();
  const [ctx, [progressRes, bugs, tasks]] = await withWorkspace(workspaceId, () => Promise.all([
    db.rpc("project_progress", { p_workspace: workspaceId }),
    fetchAll<Bug>(() => db.from("bugs").select("id, project_id, status, severity").eq("workspace_id", workspaceId)),
    // Row level security returns a client no tasks at all.
    fetchAll<Task>(() => db.from("tasks").select("id, project_id, status, due_date").eq("workspace_id", workspaceId).neq("status", "done")),
  ]));
  const client = isClient(ctx);
  const rows = projectRows(ctx.projects, ctx.members, unwrap<ProgressRow[]>(progressRes), bugs, client ? null : tasks, todayIn(ctx.profile.timezone));
  return (
    <>
      <PageHeader title="Projects" description={client ? "Projects shared with you." : "Projects you can access in this workspace."} actions={<NewProjectButton />} />
      <ProjectDirectory rows={rows} emptyView={ctx.projects.length === 0} />
      {ctx.otherProjects.length > 0 && (
        <Card className="mt-6" title={`Other projects (${ctx.otherProjects.length})`} description="You are not on these. You can see what they are, not their work." flush>
          <ul className="divide-y divide-line">
            {ctx.otherProjects.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
                <span className="min-w-0"><Link href={`/w/${workspaceId}/projects/${p.id}`} className={rowLink}>{p.name}</Link><span className="ml-2 font-mono text-xs text-faint">{p.key}</span></span>
                <Status options={PROJECT_STATUSES} value={p.status} />
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
