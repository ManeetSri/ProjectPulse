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

/**
 * Who is asking. The proxy has already confirmed the session with Supabase Auth for this request
 * (which is what notices a revoked session), so here the token's signature is verified locally
 * instead of making a second trip. Projects without asymmetric signing keys fall back to the server.
 */
export const getUser = cache(async () => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  return data?.claims.sub ? { id: data.claims.sub, email: (data.claims.email as string | undefined) ?? "" } : null;
});
