import { redirect } from "next/navigation";
import { AccessDenied } from "@/components/access-denied";
import { getWorkspace } from "@/lib/data";
import { canVisit } from "@/lib/permissions";
import { movedTo, type Query } from "@/lib/routes";

export default async function Backlog({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<Query> }) {
  const { workspaceId } = await params;
  const ctx = await getWorkspace(workspaceId);
  if (!canVisit(ctx, "backlog")) return <AccessDenied workspaceId={workspaceId} what="unplanned work" />;
  redirect(`/w/${workspaceId}/${movedTo("backlog", await searchParams)}`);
}
