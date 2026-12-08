"use client";
import { disablePush } from "./push";
import { supabase } from "./supabase/client";

/**
 * Goes somewhere as a fresh page. Used whenever the person signed in changes, so nothing kept in
 * the browser for the one before can be shown to the next.
 */
export const startOver = (to: string) => window.location.assign(to);

/** Signs out and stops push messages to this browser, so the next person does not receive them. */
export async function signOut() {
  await disablePush().catch(() => {});
  await supabase().auth.signOut();
}
