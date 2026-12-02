import { Members, type Invitation } from "@/components/features/members";
import { PageHeader } from "@/components/ui";
import { BUG_DONE } from "@/lib/constants";
import { fetchAll, getWorkspace, unwrap } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Team Members" };

export default async function Team({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const ctx = await getWorkspace(workspaceId);
  const db = await createClient();
  const invitations = ctx.role === "admin" ? unwrap<Invitation[]>(await db.from("workspace_invitations").select("id, email, role, expires_at, accepted_at, revoked_at, created_at").eq("workspace_id", workspaceId).order("created_at", { ascending: false })) : [];
  let workload: Record<string, { tasks: number; bugs: number }> | undefined;
  if (ctx.role === "admin" || ctx.role === "project_manager") {
    const [t, allBugs] = await Promise.all([
      fetchAll<{ assignee_id: string }>(() => db.from("tasks").select("id, assignee_id").eq("workspace_id", workspaceId).neq("status", "done").not("assignee_id", "is", null)),
      fetchAll<{ assignee_id: string; status: string }>(() => db.from("bugs").select("id, assignee_id, status").eq("workspace_id", workspaceId).not("assignee_id", "is", null)),
    ]);
    const b = allBugs.filter((x) => !BUG_DONE.includes(x.status));
    workload = Object.fromEntries(ctx.members.map((m) => [m.user_id, { tasks: t.filter((x) => x.assignee_id === m.user_id).length, bugs: b.filter((x) => x.assignee_id === m.user_id).length }]));
  }
  return (
    <>
      <PageHeader title="Team Members" description={ctx.role === "client" ? "People working on projects shared with you." : `Everyone in ${ctx.workspace.name}.`} />
      <Members invitations={invitations} workload={workload} />
    </>
  );
}
