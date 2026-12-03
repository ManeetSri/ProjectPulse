import "server-only";
import type { Attendance } from "@/components/features/meetings";
import { fetchAll, unwrap } from "./data";
import { createClient } from "./supabase/server";
import type { Meeting } from "./types";

/** Meetings the viewer may read, with who was invited to each. */
export async function loadMeetings(workspaceId: string) {
  const db = await createClient();
  const meetings = await fetchAll<Meeting>(() => db.from("meetings").select("*").eq("workspace_id", workspaceId).order("starts_at"));
  const attendance: Attendance[] = [];
  // Asked in batches so the request address stays short.
  for (let i = 0; i < meetings.length; i += 100) {
    attendance.push(...unwrap<Attendance[]>(await db.from("meeting_participants").select("meeting_id, user_id, response").in("meeting_id", meetings.slice(i, i + 100).map((m) => m.id))));
  }
  return { meetings, attendance };
}
