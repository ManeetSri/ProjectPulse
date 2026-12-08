import { redirect } from "next/navigation";
import { AccessDenied } from "@/components/access-denied";
import { getWorkspace } from "@/lib/data";
import { canVisit } from "@/lib/permissions";
import { movedTo } from "@/lib/routes";

export default async function MyWork({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const ctx = await getWorkspace(workspaceId);
  if (!canVisit(ctx, "my-work")) return <AccessDenied workspaceId={workspaceId} what="My work" />;
  redirect(`/w/${workspaceId}/${movedTo("my-work")}`);
}
