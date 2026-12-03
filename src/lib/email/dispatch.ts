import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runMeetingInvites } from "./meeting-invites";
import { runQueue, type DispatchSummary } from "./queue";
import { deliver, emailConfig } from "./service";

export type { DispatchSummary };

/** True when the database does not have the invitation tables yet. */
export const notUpgraded = (message: string) => /claim_meeting_invites|can_send_meeting_invites|meeting_invitations/.test(message) && /not find|does not exist|schema cache/i.test(message);

export const dispatchInvites = async (db: SupabaseClient, meetingId?: string) =>
  runMeetingInvites(db, deliver, emailConfig().sender.email, meetingId);

/** Delivers everything waiting, or returns null when email is not configured. */
export async function dispatchEmails(db: SupabaseClient) {
  if (!emailConfig().ready) return null;
  const [notices, invites] = await Promise.all([
    runQueue(db, deliver),
    dispatchInvites(db).catch((e: Error) => { if (notUpgraded(e.message)) return null; throw e; }),
  ]);
  return { ...notices, invites };
}
