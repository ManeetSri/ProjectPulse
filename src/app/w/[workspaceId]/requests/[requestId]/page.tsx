import { notFound } from "next/navigation";
import { AccessDenied } from "@/components/access-denied";
import { RequestDetail } from "@/components/features/requests";
import { Crumbs } from "@/components/shell/crumbs";
import { PageHeader, Status } from "@/components/ui";
import { REQUEST_STATUSES } from "@/lib/constants";
import { fetchAll, unwrap, withWorkspace } from "@/lib/data";
import { isUuid } from "@/lib/ids";
import { canVisit } from "@/lib/permissions";
import { createClient } from "@/lib/supabase/server";
import type { Attachment, ClientRequest, RequestComment, RequestEvent } from "@/lib/types";

export const metadata = { title: "Request" };

export default async function RequestPage({ params }: { params: Promise<{ workspaceId: string; requestId: string }> }) {
  const { workspaceId, requestId } = await params;
  if (!isUuid(requestId)) notFound();
  const db = await createClient();
  const [ctx, [found, comments, history, files]] = await withWorkspace(workspaceId, () => Promise.all([
    db.from("client_requests").select("*").eq("id", requestId).eq("workspace_id", workspaceId).maybeSingle(),
    fetchAll<RequestComment>(() => db.from("client_request_comments").select("*").eq("request_id", requestId).order("created_at")),
    // History arrives with the newest database update; without it the rest of the page still works.
    db.from("client_request_history").select("id, from_status, to_status, changed_by, note, created_at").eq("request_id", requestId).order("created_at"),
    db.from("attachments").select("*").eq("entity_type", "request").eq("entity_id", requestId).eq("status", "ready").order("created_at"),
  ]));
  if (!canVisit(ctx, "requests")) return <AccessDenied workspaceId={workspaceId} what="client requests" />;
  // A request the viewer may not read is indistinguishable from one that does not exist.
  const request = unwrap<ClientRequest | null>(found);
  if (!request) notFound();
  return (
    <>
      <Crumbs items={[{ label: "Requests", href: "/requests" }, { label: request.title }]} />
      <PageHeader title={request.title} description={<Status options={REQUEST_STATUSES} value={request.status} />} />
      <RequestDetail request={request} comments={comments.sort((a, b) => a.created_at.localeCompare(b.created_at))}
        history={(history.data ?? []) as RequestEvent[]} files={(files.data ?? []) as Attachment[]} />
    </>
  );
}
