import { createHash, randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { appBaseUrl } from "@/lib/app-url";
import { refuseAddress } from "@/lib/email/queue";
import { deliver, emailConfig } from "@/lib/email/service";
import { emailVerification } from "@/lib/email/templates";
import { createLimiter } from "@/lib/rate-limit";
import { sameOrigin } from "@/lib/same-origin";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const perPerson = createLimiter(3, 60_000);
/** One verification message per account in this window, counted in the database. */
const RESEND_AFTER_MS = 10 * 60_000;

const answer = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status });

/**
 * Sends the signed-in person a link that proves they can read their own sign-in address.
 * The address comes from the account, never from the request.
 */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return answer({ error: "Not allowed" }, 403);
  const db = await createClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return answer({ error: "Sign in required" }, 401);
  if (!perPerson(auth.user.id)) return answer({ error: "Too many requests. Wait a minute and try again." }, 429);
  const { data: status, error } = await db.rpc("my_email_status");
  if (error) return answer({ error: "Address checks are not available yet" }, 500);
  const { email, blocked, verification_sent_at: last } = status as { email: string; blocked: string | null; verification_sent_at: string | null };
  if (!blocked) return answer({ verified: true });
  if (blocked === "invalid" || blocked === "no_address") return answer({ error: "This address cannot receive mail. Change your sign-in address first." }, 400);
  const admin = createAdminClient();
  if (!admin || !emailConfig().ready) return answer({ error: "Email is not set up on this deployment" }, 503);
  if (last && Date.now() - Date.parse(last) < RESEND_AFTER_MS) return answer({ error: "A link was sent a few minutes ago. Check your inbox, or try again later." }, 429);

  const token = randomBytes(32).toString("hex");
  const now = new Date();
  const saved = await admin.from("email_status").upsert({
    user_id: auth.user.id, email, token_hash: createHash("sha256").update(token).digest("hex"),
    token_expires_at: new Date(now.getTime() + 86_400_000).toISOString(), token_sent_at: now.toISOString(), updated_at: now.toISOString(),
  }, { onConflict: "user_id" });
  if (saved.error) return answer({ error: "The link could not be created" }, 500);
  const { data: profile } = await db.from("profiles").select("full_name").eq("id", auth.user.id).maybeSingle();
  const base = appBaseUrl(process.env, request.nextUrl.origin);
  const result = await deliver("verify_email", `verify/${auth.user.id}/${now.getTime()}`, email,
    emailVerification({ recipientName: profile?.full_name, email, url: `${base}/verify-email?token=${token}` }), profile?.full_name ?? undefined);
  if (result.ok) return answer({ sent: true });
  if (result.code === "recipient") await refuseAddress(admin, email);
  return answer({ error: result.error }, 502);
}
