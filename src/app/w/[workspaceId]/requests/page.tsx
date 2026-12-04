import { AccessDenied } from "@/components/access-denied";
import { NewRequestButton, RequestList } from "@/components/features/requests";
import { PageHeader } from "@/components/ui";
import { getWorkspace, unwrap } from "@/lib/data";
import { can, canVisit } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { ClientRequest } from "@/lib/types";

export const metadata = { title: "Requests" };

export default async function Requests({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  const ctx = await getWorkspace(workspaceId);
  if (!canVisit(ctx, "requests")) return <AccessDenied workspaceId={workspaceId} what="client requests" />;
  const db = await createClient();
  // Row level security returns a client their own requests, and reviewers those of their projects.
  const rows = unwrap<ClientRequest[]>(await db.from("client_requests").select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(500));
  return (
    <>
      <PageHeader title="Requests" description={can(ctx, "client_request.review") ? "What clients have asked for on your projects." : "What you have asked for, and the answers."} actions={<NewRequestButton />} />
      <RequestList rows={rows} />
    </>
  );
}
