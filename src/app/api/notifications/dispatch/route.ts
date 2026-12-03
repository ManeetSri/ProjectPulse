import { NextResponse, type NextRequest } from "next/server";
import { runDeliveries } from "@/lib/deliveries";
import { createLimiter } from "@/lib/rate-limit";
import { sameOrigin } from "@/lib/same-origin";
import { getUser } from "@/lib/supabase/server";

export const maxDuration = 60;
const perPerson = createLimiter(30, 60_000);

/**
 * Delivers notifications the database has just created, as web push and email. Any signed-in user
 * may ask for delivery; content and recipients are decided on the server and nothing about other
 * people is returned.
 */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  // The app asks after changes; anything far beyond that is refused. Whatever waits goes out with the next request.
  if (!perPerson(user.id)) return NextResponse.json({ ok: true, throttled: true }, { status: 429, headers: { "retry-after": "60" } });
  const result = await runDeliveries();
  return NextResponse.json({ ok: result.push !== "failed" && result.email !== "failed" });
}
