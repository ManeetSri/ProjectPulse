import { redirect } from "next/navigation";
import { AccessDenied } from "@/components/access-denied";
import { getWorkspace } from "@/lib/data";
import { canVisit } from "@/lib/permissions";
import { movedTo, type Query } from "@/lib/routes";

export default async function Board({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<Query> }) {
  const { workspaceId } = await params;
  const ctx = await getWorkspace(workspaceId);
  if (!canVisit(ctx, "board")) return <AccessDenied workspaceId={workspaceId} what="the board" />;
  redirect(`/w/${workspaceId}/${movedTo("board", await searchParams)}`);
}
