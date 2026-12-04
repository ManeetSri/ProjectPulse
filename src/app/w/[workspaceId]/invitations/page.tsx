import { AccessDenied } from "@/components/access-denied";
import { InviteButton, Invitations } from "@/components/features/members";
import { PageHeader } from "@/components/ui";
import { getWorkspace } from "@/lib/data";
import { loadMembership } from "@/lib/members";
import { isWritable, canVisit } from "@/lib/permissions";

export const metadata = { title: "Invitations" };

export default async function InvitationsPage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const ctx = await getWorkspace(workspaceId);
  if (!canVisit(ctx, "invitations")) return <AccessDenied workspaceId={workspaceId} what="invitations" />;
  const { invitations } = await loadMembership(ctx);
  return (
    <>
      <PageHeader title="Invitations" description={`People invited to ${ctx.workspace.name}.`} actions={isWritable(ctx) && <InviteButton />} />
      <Invitations invitations={invitations} />
    </>
  );
}
