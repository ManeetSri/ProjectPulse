import Link from "next/link";
import { notFound } from "next/navigation";
import { MeetingView } from "@/components/features/meetings";
import { getWorkspace, unwrap } from "@/lib/data";
import { isUuid } from "@/lib/ids";
import { createClient } from "@/lib/supabase/server";
import type { ActionItem, Attachment, Meeting, MeetingNote, Participant } from "@/lib/types";

export const metadata = { title: "Meeting" };

export default async function MeetingPage({ params }: { params: Promise<{ workspaceId: string; meetingId: string }> }) {
  const { workspaceId, meetingId } = await params;
  await getWorkspace(workspaceId);
  if (!isUuid(meetingId)) notFound();
  const db = await createClient();
  const meeting = unwrap<Meeting | null>(await db.from("meetings").select("*").eq("id", meetingId).eq("workspace_id", workspaceId).maybeSingle());
  if (!meeting) notFound();
  const [participants, notes, actions, files] = await Promise.all([
    db.from("meeting_participants").select("meeting_id, user_id, response").eq("meeting_id", meetingId),
    db.from("meeting_notes").select("*").eq("meeting_id", meetingId).order("created_at"),
    db.from("action_items").select("*").eq("meeting_id", meetingId).order("created_at"),
    db.from("attachments").select("*").eq("entity_type", "meeting").eq("entity_id", meetingId).eq("status", "ready").order("created_at"),
  ]);
  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-3 text-xs text-muted"><Link href={`/w/${workspaceId}/meetings`} className="hover:underline">Meetings & Calendar</Link> / {meeting.title}</nav>
      <MeetingView meeting={meeting} participants={unwrap<Participant[]>(participants)} notes={unwrap<MeetingNote[]>(notes)} actions={unwrap<ActionItem[]>(actions)} files={unwrap<Attachment[]>(files)} />
    </>
  );
}
