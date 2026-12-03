import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { appBaseUrl } from "@/lib/app-url";
import { roleLabel } from "@/lib/email/compose";
import { emailConfig, sendWorkspaceInvitation } from "@/lib/email/service";
import { fmtDate } from "@/lib/format";
import { sameOrigin } from "@/lib/same-origin";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Emails one open invitation. The caller must hold the link's token and be allowed to read the
 * invitation, which row level security limits to people who manage that workspace's members.
 * Recipient, workspace and role come from the database, never from the request. With the secret
 * key the attempt is also recorded in the outbox, which prevents double sends and receives
 * Brevo's delivery events.
 */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
  const token = typeof body?.token === "string" && /^[0-9a-f]{64}$/.test(body.token) ? body.token : null;
  if (!token) return NextResponse.json({ error: "Invalid invitation" }, { status: 400 });
  const db = await createClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const { data: invitation } = await db.from("workspace_invitations").select("*")
    .eq("token_hash", createHash("sha256").update(token).digest("hex")).maybeSingle();
  if (!invitation || invitation.accepted_at || invitation.revoked_at || invitation.expires_at < new Date().toISOString()) {
    return NextResponse.json({ error: "That invitation is not open" }, { status: 404 });
  }
  const config = emailConfig();
  if (!config.ready) return NextResponse.json({ sent: false, configured: false, ...(config.state === "invalid" ? { problem: config.problems[0] } : {}) });
  if (invitation.email_sent_at && !invitation.email_error) return NextResponse.json({ sent: true, configured: true, already: true });

  const record = async (failure: string | null) => {
    await db.rpc("record_invitation_email", { p_invitation: invitation.id, p_error: failure });
    return NextResponse.json(failure ? { sent: false, configured: true, error: failure } : { sent: true, configured: true });
  };

  const admin = createAdminClient();
  const dedupe = `invitation:${invitation.id}`;
  let tracked = false;
  if (admin) {
    const blocked = await admin.from("email_suppressions").select("email").eq("email", invitation.email.toLowerCase()).maybeSingle();
    if (blocked.data) return record("This address bounced or reported mail as spam earlier, so it is not emailed again");
    // The unique key lets exactly one request send; a failed attempt may be taken over.
    const row = { kind: "invitation", invitation_id: invitation.id, workspace_id: invitation.workspace_id, to_email: invitation.email, dedupe_key: dedupe, status: "sending", attempts: 1 };
    const created = await admin.from("email_outbox").insert(row);
    if (!created.error) tracked = true;
    else if (created.error.code === "23505") {
      const retried = await admin.from("email_outbox").update({ status: "sending", updated_at: new Date().toISOString() }).eq("dedupe_key", dedupe).eq("status", "failed").select("id");
      if (!retried.data?.length) return NextResponse.json({ sent: false, configured: true, error: "This invitation is already being sent" });
      tracked = true;
    }
    // Any other error means the email tables are not there yet; the invitation is still sent.
  }

  const [{ data: workspace }, { data: profile }, { data: projects }] = await Promise.all([
    db.from("workspaces").select("name").eq("id", invitation.workspace_id).single(),
    db.from("profiles").select("full_name, email, timezone").eq("id", auth.user.id).single(),
    db.from("projects").select("name").in("id", invitation.project_ids ?? []),
  ]);
  // The link uses the configured site address so a forged Host header cannot redirect invitees.
  const result = await sendWorkspaceInvitation(invitation.id, invitation.email, {
    workspace: workspace?.name ?? "a workspace", inviter: profile?.full_name || profile?.email || "A teammate",
    role: roleLabel(invitation.role), projects: (projects ?? []).map((p) => p.name),
    url: `${appBaseUrl(process.env, request.nextUrl.origin)}/invite/${token}`, expires: fmtDate(invitation.expires_at, profile?.timezone),
  });
  const accepted = result.ok || Boolean(result.duplicate);
  if (admin && tracked) {
    await admin.from("email_outbox").update({ status: accepted ? "accepted" : "failed", provider_id: result.ok ? result.id : null, error: result.ok ? null : result.error.slice(0, 300), updated_at: new Date().toISOString() }).eq("dedupe_key", dedupe);
    if (accepted) await admin.from("workspace_invitations").update({ email_status: "accepted" }).eq("id", invitation.id);
  }
  return record(result.ok || result.duplicate ? null : result.error);
}
