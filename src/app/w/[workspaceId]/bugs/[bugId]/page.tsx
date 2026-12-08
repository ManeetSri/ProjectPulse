import { notFound } from "next/navigation";
import { BugView } from "@/components/features/bugs";
import { Crumbs } from "@/components/shell/crumbs";
import { unwrap, withWorkspace } from "@/lib/data";
import { isUuid } from "@/lib/ids";
import { createClient } from "@/lib/supabase/server";
import type { Activity, Attachment, Bug, Comment, StatusEvent } from "@/lib/types";

export const metadata = { title: "Bug" };

type Ref = { id: string; key: string; title: string } | null;

export default async function BugPage({ params }: { params: Promise<{ workspaceId: string; bugId: string }> }) {
  const { workspaceId, bugId } = await params;
  if (!isUuid(bugId)) notFound();
  const db = await createClient();
  const [ctx, [found, comments, attachments, history, activity]] = await withWorkspace(workspaceId, () => Promise.all([
    // The related task comes with the bug; row level security leaves it out for those who may not see it.
    db.from("bugs").select("*, tasks(id, key, title)").eq("id", bugId).eq("workspace_id", workspaceId).maybeSingle(),
    db.from("bug_comments").select("*").eq("bug_id", bugId).order("created_at"),
    db.from("attachments").select("*").eq("entity_type", "bug").eq("entity_id", bugId).eq("status", "ready").order("created_at"),
    db.from("bug_status_history").select("*").eq("bug_id", bugId).order("created_at"),
    db.from("activity_logs").select("*").eq("entity_id", bugId).order("created_at", { ascending: false }).limit(30),
  ]));
  const row = unwrap<(Bug & { tasks?: Ref }) | null>(found);
  if (!row) notFound();
  const bug = { ...row };
  delete bug.tasks;
  // Only a duplicate needs a second trip.
  const original = bug.duplicate_of_id ? unwrap<Ref>(await db.from("bugs").select("id, key, title").eq("id", bug.duplicate_of_id).maybeSingle()) : null;
  const project = ctx.projects.find((p) => p.id === bug.project_id);
  return (
    <>
      <Crumbs items={[{ label: "Bugs", href: "/bugs" }, { label: project?.name ?? "Project", href: `/projects/${bug.project_id}?tab=bugs` }, { label: bug.key }]} />
      <BugView bug={bug} comments={unwrap<Comment[]>(comments)} attachments={unwrap<Attachment[]>(attachments)} history={unwrap<StatusEvent[]>(history)}
        activity={unwrap<Activity[]>(activity)} relatedTask={row.tasks ?? null} original={original} />
    </>
  );
}
