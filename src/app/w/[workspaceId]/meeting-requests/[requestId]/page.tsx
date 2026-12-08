import { notFound } from "next/navigation";
import { MeetingRequestDetail } from "@/components/features/meeting-requests";
import { Crumbs } from "@/components/shell/crumbs";
import { PageHeader } from "@/components/ui";
import { unwrap, withWorkspace } from "@/lib/data";
import { isUuid } from "@/lib/ids";
import { createClient } from "@/lib/supabase/server";
import type { MeetingRequest } from "@/lib/types";

export const metadata = { title: "Meeting request" };

export default async function MeetingRequestPage({ params }: { params: Promise<{ workspaceId: string; requestId: string }> }) {
  const { workspaceId, requestId } = await params;
  if (!isUuid(requestId)) notFound();
  const db = await createClient();
  // Row level security returns it to the person who asked and to the project's reviewers.
  const [, found] = await withWorkspace(workspaceId, async () => db.from("meeting_requests").select("*").eq("id", requestId).eq("workspace_id", workspaceId).maybeSingle());
  const request = unwrap<MeetingRequest | null>(found);
  if (!request) notFound();
  return (
    <>
      <Crumbs items={[{ label: "Meetings", href: "/meetings?view=requests" }, { label: request.title }]} />
      <PageHeader title={request.title} description="Meeting request" />
      <MeetingRequestDetail request={request} />
    </>
  );
}
