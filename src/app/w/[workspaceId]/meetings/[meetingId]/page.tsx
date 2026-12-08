import { notFound } from "next/navigation";
import { AssistButton } from "@/components/ai/assist";
import type { SyncDetail } from "@/components/features/meeting-zoom";
import { MeetingView, type MeetingEmail } from "@/components/features/meetings";
import { Crumbs } from "@/components/shell/crumbs";
import { unwrap, withWorkspace } from "@/lib/data";
import { isUuid } from "@/lib/ids";
import { createClient } from "@/lib/supabase/server";
import type { ActionItem, Attachment, Meeting, MeetingNote, Participant } from "@/lib/types";

export const metadata = { title: "Meeting" };

export default async function MeetingPage({ params }: { params: Promise<{ workspaceId: string; meetingId: string }> }) {
  const { workspaceId, meetingId } = await params;
  if (!isUuid(meetingId)) notFound();
  const db = await createClient();
  const [, [found, participants, notes, actions, files, invitations, sync, guests]] = await withWorkspace(workspaceId, () => Promise.all([
    db.from("meetings").select("*").eq("id", meetingId).eq("workspace_id", workspaceId).maybeSingle(),
    db.from("meeting_participants").select("meeting_id, user_id, response").eq("meeting_id", meetingId),
    db.from("meeting_notes").select("*").eq("meeting_id", meetingId).order("created_at"),
    db.from("action_items").select("*").eq("meeting_id", meetingId).order("created_at"),
    db.from("attachments").select("*").eq("entity_type", "meeting").eq("entity_id", meetingId).eq("status", "ready").order("created_at"),
    // Absent until the database has been upgraded, in which case no email status is shown.
    db.from("meeting_invitations").select("user_id, method, status, error").eq("meeting_id", meetingId),
    // Both answer only for people who may change the meeting.
    db.rpc("meeting_sync_detail", { p_meeting: meetingId }),
    db.from("meeting_guests").select("email").eq("meeting_id", meetingId).order("email"),
  ]));
  // Nothing else about a meeting the viewer may not read is returned either.
  const meeting = unwrap<Meeting | null>(found);
  if (!meeting) notFound();
  return (
    <>
      <Crumbs items={[{ label: "Meetings", href: "/meetings" }, { label: meeting.title }]} />
      {meeting.project_id && <div className="mb-3 flex justify-end empty:hidden"><AssistButton feature="report" label="Summarise with AI" projectId={meeting.project_id} ids={{ meetingId }} initial={{ kind: "meeting" }} /></div>}
      <MeetingView meeting={meeting} participants={unwrap<Participant[]>(participants)} notes={unwrap<MeetingNote[]>(notes)} actions={unwrap<ActionItem[]>(actions)} files={unwrap<Attachment[]>(files)} invitations={(invitations.data ?? []) as MeetingEmail[]} sync={(sync.data ?? null) as SyncDetail | null} guests={((guests.data ?? []) as { email: string }[]).map((g) => g.email)} />
    </>
  );
}
