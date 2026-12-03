import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runQueue, type DispatchSummary } from "./queue";
import { deliver, emailConfig } from "./service";

export type { DispatchSummary };

/** Delivers the outbox, or returns null when email is not configured. */
export const dispatchEmails = async (db: SupabaseClient) => (emailConfig().ready ? runQueue(db, deliver) : null);
