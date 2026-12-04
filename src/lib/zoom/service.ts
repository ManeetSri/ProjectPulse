import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appBaseUrl } from "../app-url";
import { readZoomConfig } from "./config";
import { runMeetingSync } from "./sync";

export const zoomConfig = () => readZoomConfig(process.env);

/** Delivers waiting meeting changes, or null when Zoom is not set up on this deployment. */
export async function syncMeetings(db: SupabaseClient, meetingId?: string) {
  const config = zoomConfig();
  if (!config.ready) return null;
  return runMeetingSync(db, config, appBaseUrl(process.env), meetingId);
}
