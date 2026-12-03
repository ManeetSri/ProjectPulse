import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { cache } from "react";
import { SUPABASE_KEY, SUPABASE_URL } from "./env";
import { serverRealtime } from "./node-realtime";

/** Server client acting as the signed-in user (RLS applies). */
export const createClient = cache(async () => {
  const store = await cookies();
  return createServerClient(SUPABASE_URL, SUPABASE_KEY, {
    ...serverRealtime,
    cookies: {
      getAll: () => store.getAll(),
      setAll: (items) => {
        try {
          for (const { name, value, options } of items) store.set(name, value, options);
        } catch {
          // Server Components cannot write cookies; the proxy refreshes the session instead.
        }
      },
    },
  });
});

export const getUser = cache(async () => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return data.user;
});
