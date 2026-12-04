import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createLimiter } from "@/lib/rate-limit";
import { sameOrigin } from "@/lib/same-origin";
import { createAdminClient } from "@/lib/supabase/admin";

const perAddress = createLimiter(20, 60_000);

/**
 * Completes a verification. The token is the proof, so no session is needed. It takes a button
 * press rather than a page load, so a mail scanner opening the link does not confirm anything.
 */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  if (!perAddress(request.headers.get("x-forwarded-for")?.split(",")[0] ?? "unknown")) return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  const token = String((await request.formData().catch(() => null))?.get("token") ?? "");
  const admin = createAdminClient();
  let ok = false;
  if (admin && /^[0-9a-f]{64}$/.test(token)) {
    const { data, error } = await admin.rpc("confirm_email_verification", { p_token_hash: createHash("sha256").update(token).digest("hex") });
    ok = !error && data === true;
  }
  // A relative address keeps the visitor on the host they came from.
  return new NextResponse(null, { status: 303, headers: { location: `/verify-email?result=${ok ? "done" : "invalid"}` } });
}
