import "server-only";
import type { Attendance } from "@/components/features/meetings";
import { fetchAll } from "./data";
import { createClient } from "./supabase/server";
import type { Meeting } from "./types";

/** Meetings the viewer may read, with who was invited to each, asked for in one go. */
export async function loadMeetings(workspaceId: string) {
  const db = await createClient();
  const rows = await fetchAll<Meeting & { meeting_participants: Attendance[] }>(() =>
    db.from("meetings").select("*, meeting_participants(meeting_id, user_id, response)").eq("workspace_id", workspaceId).order("starts_at"));
  return {
    meetings: rows.map((row) => { const meeting: Meeting & { meeting_participants?: Attendance[] } = { ...row }; delete meeting.meeting_participants; return meeting as Meeting; }),
    attendance: rows.flatMap((row) => row.meeting_participants),
  };
}
