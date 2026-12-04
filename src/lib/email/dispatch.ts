import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runMeetingInvites } from "./meeting-invites";
import { runMeetingMail } from "./meeting-mail";
import { runQueue, type DispatchSummary } from "./queue";
import { deliver, emailConfig } from "./service";

export type { DispatchSummary };

/** True when the database does not have the invitation tables yet. */
export const notUpgraded = (message: string) => /claim_meeting_invites|can_send_meeting_invites|meeting_invitations/.test(message) && /not find|does not exist|schema cache/i.test(message);

export const dispatchInvites = async (db: SupabaseClient, meetingId?: string) =>
  runMeetingInvites(db, deliver, emailConfig().sender.email, meetingId);

/** Invitations for Zoom meetings. Null while the database does not have them yet. */
export const dispatchMeetingMail = async (db: SupabaseClient) =>
  runMeetingMail(db, deliver, emailConfig().sender.email).catch((e: Error) => {
    if (/claim_meeting_mail|meeting_mail/.test(e.message) && /not find|does not exist|schema cache/i.test(e.message)) return null;
    throw e;
  });

/** Delivers everything waiting, or returns null when email is not configured. */
export async function dispatchEmails(db: SupabaseClient) {
  if (!emailConfig().ready) return null;
  const [notices, invites, zoom] = await Promise.all([
    runQueue(db, deliver),
    dispatchInvites(db).catch((e: Error) => { if (notUpgraded(e.message)) return null; throw e; }),
    dispatchMeetingMail(db),
  ]);
  return { ...notices, invites, zoom };
}
