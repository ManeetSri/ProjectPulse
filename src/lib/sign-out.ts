"use client";
import { disablePush } from "./push";
import { supabase } from "./supabase/client";

/** Signs out and stops push messages to this browser, so the next person does not receive them. */
export async function signOut() {
  await disablePush().catch(() => {});
  await supabase().auth.signOut();
}
