import { NextResponse, type NextRequest } from "next/server";
import { appBaseUrl } from "@/lib/app-url";
import { authMessages, verifyHook, type HookPayload } from "@/lib/email/auth";
import { deliver, emailConfig } from "@/lib/email/service";
import { createAdminClient } from "@/lib/supabase/admin";
import { SUPABASE_URL } from "@/lib/supabase/env";

export const maxDuration = 10;
export const dynamic = "force-dynamic";

/** The shape Supabase expects. Only 429 and 503 with retry-after are tried again by Supabase. */
const failure = (status: number, message: string, retry?: boolean) =>
  NextResponse.json({ error: { http_code: status, message } }, { status, headers: retry ? { "retry-after": "2" } : undefined });

/**
 * Delivers Supabase Auth's messages (confirmation, password reset, email change, security
 * notices) through Gmail. Only requests signed with the hook secret are accepted. Supabase allows
 * five seconds, so there is a single quick attempt.
 */
export async function POST(request: NextRequest) {
  const secret = process.env.SUPABASE_SEND_EMAIL_HOOK_SECRET?.trim();
  if (!secret) return failure(503, "The email hook is not configured");
  const body = await request.text();
  const id = request.headers.get("webhook-id");
  if (body.length > 64_000 || !verifyHook(secret, { id, timestamp: request.headers.get("webhook-timestamp"), signature: request.headers.get("webhook-signature") }, body)) {
    return failure(401, "Signature check failed");
  }
  if (!emailConfig().ready) return failure(500, "Email delivery is not configured");
  let payload: HookPayload;
  try { payload = JSON.parse(body); } catch { return failure(400, "Unreadable request"); }
  const messages = authMessages(payload, SUPABASE_URL, appBaseUrl(process.env, request.nextUrl.origin));
  const admin = createAdminClient();
  for (const [index, message] of messages.entries()) {
    // Remembered per message, so a repeated request cannot send one twice.
    const mark = `hook:${id}:${index}`;
    if (admin) {
      const { error } = await admin.from("email_events").insert({ id: mark });
      if (error?.code === "23505") continue;
    }
    const result = await deliver("auth", mark, message.to, message.mail, undefined, { maxAttempts: 1 });
    if (!result.ok) {
      if (admin && !result.unconfirmed) await admin.from("email_events").delete().eq("id", mark);
      return failure(result.retryable ? 503 : 500, "The email could not be sent", result.retryable);
    }
  }
  return NextResponse.json({});
}
