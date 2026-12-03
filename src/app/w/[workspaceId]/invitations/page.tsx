import { redirect } from "next/navigation";
import { InviteButton, Invitations } from "@/components/features/members";
import { PageHeader } from "@/components/ui";
import { getWorkspace } from "@/lib/data";
import { loadMembership } from "@/lib/members";
import { can, isWritable } from "@/lib/permissions";

export const metadata = { title: "Invitations" };

export default async function InvitationsPage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const ctx = await getWorkspace(workspaceId);
  if (!can(ctx, "workspace.manage_members")) redirect(`/w/${workspaceId}/team`);
  const { invitations } = await loadMembership(ctx);
  return (
    <>
      <PageHeader title="Invitations" description={`People invited to ${ctx.workspace.name}.`} actions={isWritable(ctx) && <InviteButton />} />
      <Invitations invitations={invitations} />
    </>
  );
}
