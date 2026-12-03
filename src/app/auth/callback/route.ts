import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/theme";

/** Landing point for email confirmation and password reset links. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const code = params.get("code"), tokenHash = params.get("token_hash"), type = params.get("type") as EmailOtpType | null;
  const supabase = await createClient();
  let failed = true;
  if (code) failed = !!(await supabase.auth.exchangeCodeForSession(code)).error;
  else if (tokenHash && type) failed = !!(await supabase.auth.verifyOtp({ token_hash: tokenHash, type })).error;
  const message = params.get("message"); // shown by Supabase after the first of two email-change confirmations
  // Only a fixed code reaches the login page: neither library errors nor text from the link are displayed.
  const target = failed ? (message && !code && !tokenHash ? safeNext(params.get("next")) : "/login?error=link")
    : type === "recovery" ? "/reset-password" : safeNext(params.get("next"));
  return NextResponse.redirect(new URL(target, request.url));
}
