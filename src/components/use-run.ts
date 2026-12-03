"use client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useRef, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { flushDeliveries } from "@/lib/delivery-flush";
import type { Change } from "@/lib/overlay";
import { play, type Sound } from "@/lib/sound";
import { useFeedback } from "./feedback";
import { useMutate } from "./live";

type Result<T> = PromiseLike<{ data: T | null; error: { message: string; code?: string } | null }>;

export function friendlyError(e: unknown) {
  const err = e as { message?: string; code?: string };
  const message = err?.message ?? "Something went wrong";
  if (/row-level security|permission denied for/i.test(message)) return "You don't have permission to do that.";
  if (err?.code === "23505" && /projects_workspace_id_key_key/.test(message)) return "That project key is already used in this workspace.";
  if (err?.code === "23505" && /duplicate key/.test(message)) return "That already exists.";
  if (/violates check constraint/i.test(message)) return "Some values are not valid. Check dates, lengths and links.";
  if (/schema cache|column .* does not exist|relation .* does not exist/i.test(message)) return "This needs the latest database update (supabase/upgrade.sql).";
  if (/Failed to fetch/i.test(message)) return "Could not reach the server. Check your connection.";
  return message;
}

export async function must<T>(query: Result<T>): Promise<T> {
  const { data, error } = await query;
  if (error) throw error;
  return data as T;
}

/** For update/delete: Row Level Security filters rows silently, so "nothing changed" is a refusal. */
export async function mustAffect(query: Result<unknown>) {
  const rows = await must(query);
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("You don't have permission to do that.");
}

export type RunOptions = {
  /** Shown at once and undone automatically if the write fails. */
  optimistic?: Change | Change[];
  sound?: Sound;
};

/** Runs a mutation as the signed-in user, reports the outcome and refreshes server data. */
export function useRun() {
  const { toast } = useFeedback();
  const mutate = useMutate();
  const [saving, setSaving] = useState(false);
  const running = useRef(0);

  async function run(action: (db: SupabaseClient, apply: (change: Change | Change[]) => void) => Promise<unknown>, success?: string, options?: RunOptions): Promise<boolean> {
    running.current++;
    setSaving(true);
    try {
      await mutate((apply) => action(supabase(), apply), options?.optimistic);
      if (success) toast(success);
      if (options?.sound) play(options.sound);
      flushDeliveries();
      return true;
    } catch (e) {
      toast(friendlyError(e), "error");
      return false;
    } finally {
      if (--running.current === 0) setSaving(false);
    }
  }
  return { run, busy: saving };
}
