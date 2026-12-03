"use client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { supabase } from "@/lib/supabase/client";
import { flushDeliveries } from "@/lib/delivery-flush";
import { useFeedback } from "./feedback";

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

/** Runs a mutation as the signed-in user, reports the outcome and refreshes server data. */
export function useRun() {
  const { toast } = useFeedback();
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [refreshing, startTransition] = useTransition();

  async function run(action: (db: SupabaseClient) => Promise<unknown>, success?: string): Promise<boolean> {
    setSaving(true);
    try {
      await action(supabase());
      if (success) toast(success);
      startTransition(() => router.refresh());
      flushDeliveries();
      return true;
    } catch (e) {
      toast(friendlyError(e), "error");
      startTransition(() => router.refresh());
      return false;
    } finally {
      setSaving(false);
    }
  }
  return { run, busy: saving || refreshing };
}
