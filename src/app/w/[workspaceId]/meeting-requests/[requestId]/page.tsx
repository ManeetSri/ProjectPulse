import { notFound } from "next/navigation";
import { MeetingRequestDetail } from "@/components/features/meeting-requests";
import { Crumbs } from "@/components/shell/crumbs";
import { PageHeader } from "@/components/ui";
import { getWorkspace, unwrap } from "@/lib/data";
import { isUuid } from "@/lib/ids";
import { createClient } from "@/lib/supabase/server";
import type { MeetingRequest } from "@/lib/types";

export const metadata = { title: "Meeting request" };

export default async function MeetingRequestPage({ params }: { params: Promise<{ workspaceId: string; requestId: string }> }) {
  const { workspaceId, requestId } = await params;
  await getWorkspace(workspaceId);
  if (!isUuid(requestId)) notFound();
  const db = await createClient();
  // Row level security returns it to the person who asked and to the project's reviewers.
  const request = unwrap<MeetingRequest | null>(await db.from("meeting_requests").select("*").eq("id", requestId).eq("workspace_id", workspaceId).maybeSingle());
  if (!request) notFound();
  return (
    <>
      <Crumbs items={[{ label: "Meetings", href: "/meetings?view=requests" }, { label: request.title }]} />
      <PageHeader title={request.title} description="Meeting request" />
      <MeetingRequestDetail request={request} />
    </>
  );
}
