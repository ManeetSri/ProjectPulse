import { AccessDenied } from "@/components/access-denied";
import { NewRequestButton } from "@/components/dialogs/request-dialog";
import { RequestList } from "@/components/features/requests";
import { PageHeader } from "@/components/ui";
import { unwrap, withWorkspace } from "@/lib/data";
import { can, canVisit } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { ClientRequest } from "@/lib/types";

export const metadata = { title: "Requests" };

export default async function Requests({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const db = await createClient();
  // Row level security returns a client their own requests, and reviewers those of their projects.
  const [ctx, found] = await withWorkspace(workspaceId, async () => db.from("client_requests").select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(500));
  if (!canVisit(ctx, "requests")) return <AccessDenied workspaceId={workspaceId} what="client requests" />;
  const rows = unwrap<ClientRequest[]>(found);
  return (
    <>
      <PageHeader title="Requests" description={can(ctx, "client_request.review") ? "What clients have asked for on your projects." : "What you have asked for, and the answers."} actions={<NewRequestButton />} />
      <RequestList rows={rows} />
    </>
  );
}
