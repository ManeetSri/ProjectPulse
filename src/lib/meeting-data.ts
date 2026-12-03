import "server-only";
import type { Attendance } from "@/components/features/meetings";
import { fetchAll, inBatches, unwrap } from "./data";
import { createClient } from "./supabase/server";
import type { Meeting } from "./types";

/** Meetings the viewer may read, with who was invited to each. */
export async function loadMeetings(workspaceId: string) {
  const db = await createClient();
  const meetings = await fetchAll<Meeting>(() => db.from("meetings").select("*").eq("workspace_id", workspaceId).order("starts_at"));
  const attendance = await inBatches(meetings.map((m) => m.id), async (ids) =>
    unwrap<Attendance[]>(await db.from("meeting_participants").select("meeting_id, user_id, response").in("meeting_id", ids)));
  return { meetings, attendance };
}
