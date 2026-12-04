import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appBaseUrl } from "../app-url";
import { readGoogleConfig } from "./config";
import { runMeetingSync } from "./sync";

export const googleConfig = (origin?: string) => readGoogleConfig(process.env, origin);

/** Delivers waiting meeting changes, or null when Google is not set up on this deployment. */
export async function syncMeetings(db: SupabaseClient, meetingId?: string) {
  const config = googleConfig();
  if (!config.ready) return null;
  return runMeetingSync(db, config, appBaseUrl(process.env), meetingId);
}
