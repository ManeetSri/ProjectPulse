import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isConfigured, SUPABASE_KEY, SUPABASE_URL } from "@/lib/supabase/env";
import { serverRealtime } from "@/lib/supabase/node-realtime";

// The sign-in email hook and the scheduled route carry their own secrets instead of a session.
const PUBLIC = ["/login", "/signup", "/forgot-password", "/auth", "/invite", "/setup", "/privacy", "/terms", "/api/auth", "/api/cron", "/verify-email", "/api/email/verify/confirm"];

/** Renews the Supabase session cookie and sends signed-out visitors to the login page. */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (!isConfigured) {
    return pathname === "/setup" ? NextResponse.next() : NextResponse.redirect(new URL("/setup", request.url));
  }
  let response = NextResponse.next({ request });
  const supabase = createServerClient(SUPABASE_URL, SUPABASE_KEY, {
    ...serverRealtime,
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (items, headers) => {
        for (const { name, value } of items) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of items) response.cookies.set(name, value, options);
        // A response that sets sign-in cookies must never be cached and handed to someone else.
        for (const [name, value] of Object.entries(headers ?? {})) response.headers.set(name, value);
      },
    },
  });
  // The token's signature and expiry are checked here, and an expiring session is renewed. Supabase
  // is not asked about every request: a session ended elsewhere is noticed when its token expires.
  // What a person may read or change is still decided by the database on every query.
  const { data } = await supabase.auth.getClaims();
  const isPublic = PUBLIC.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  if (!data?.claims.sub && !isPublic) {
    if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
    const url = new URL("/login", request.url);
    if (pathname !== "/") url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|firebase-messaging-sw.js|brand/animations/|.*\\.(?:png|jpg|svg|webp)$).*)"],
};
