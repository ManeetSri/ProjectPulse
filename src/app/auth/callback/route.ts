import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeNext } from "@/lib/theme";

/** Landing point for email confirmation and password reset links. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const code = params.get("code"), tokenHash = params.get("token_hash"), type = params.get("type") as EmailOtpType | null;
  const supabase = await createClient();
  let error: string | null = params.get("error_description") ?? "That link is invalid or has expired.";
  if (code) error = (await supabase.auth.exchangeCodeForSession(code)).error?.message ?? null;
  else if (tokenHash && type) error = (await supabase.auth.verifyOtp({ token_hash: tokenHash, type })).error?.message ?? null;
  const target = error ? `/login?error=${encodeURIComponent(error)}` : type === "recovery" ? "/reset-password" : safeNext(params.get("next"));
  return NextResponse.redirect(new URL(target, request.url));
}
