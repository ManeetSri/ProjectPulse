import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { optionOf, ROLES } from "@/lib/constants";
import { emailConfigured, sendEmail } from "@/lib/email-server";
import { fmtDate } from "@/lib/format";
import { invitationEmail } from "@/lib/invitation-email";
import { sameOrigin } from "@/lib/same-origin";
import { createClient } from "@/lib/supabase/server";

/**
 * Emails one open invitation. The caller must hold the link's token and be allowed to read the
 * invitation, which row level security limits to people who manage that workspace's members.
 * Recipient, workspace and role come from the database, never from the request.
 */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
  const token = typeof body?.token === "string" && /^[0-9a-f]{64}$/.test(body.token) ? body.token : null;
  if (!token) return NextResponse.json({ error: "Invalid invitation" }, { status: 400 });
  const db = await createClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const { data: invitation } = await db.from("workspace_invitations").select("id, email, role, workspace_id, expires_at, accepted_at, revoked_at")
    .eq("token_hash", createHash("sha256").update(token).digest("hex")).maybeSingle();
  if (!invitation || invitation.accepted_at || invitation.revoked_at || invitation.expires_at < new Date().toISOString()) {
    return NextResponse.json({ error: "That invitation is not open" }, { status: 404 });
  }
  if (!emailConfigured()) return NextResponse.json({ sent: false, configured: false });
  const [{ data: workspace }, { data: profile }] = await Promise.all([
    db.from("workspaces").select("name").eq("id", invitation.workspace_id).single(),
    db.from("profiles").select("full_name, email, timezone").eq("id", auth.user.id).single(),
  ]);
  // The link uses the configured site address so a forged Host header cannot redirect invitees.
  const site = (process.env.NEXT_PUBLIC_SITE_URL || request.nextUrl.origin).replace(/\/+$/, "");
  const failure = await sendEmail(invitation.email, invitationEmail({
    workspace: workspace?.name ?? "a workspace", inviter: profile?.full_name || profile?.email || "A teammate",
    role: optionOf(ROLES, invitation.role).label, url: `${site}/invite/${token}`, expires: fmtDate(invitation.expires_at, profile?.timezone),
  }));
  await db.rpc("record_invitation_email", { p_invitation: invitation.id, p_error: failure });
  return NextResponse.json(failure ? { sent: false, configured: true, error: failure } : { sent: true, configured: true });
}
