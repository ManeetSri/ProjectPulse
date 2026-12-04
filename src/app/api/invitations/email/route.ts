import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { appBaseUrl } from "@/lib/app-url";
import { roleLabel } from "@/lib/email/compose";
import { refuseAddress } from "@/lib/email/queue";
import { emailConfig, sendWorkspaceInvitation } from "@/lib/email/service";
import { fmtDate } from "@/lib/format";
import { sameOrigin } from "@/lib/same-origin";
import { createLimiter } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/** Durable limits, counted from the outbox, so one manager cannot turn invitations into bulk mail. */
const PER_WORKSPACE_HOUR = 30;
const PER_ADDRESS_DAY = 5;
const RETRY_AFTER_MS = 60_000;
const perPerson = createLimiter(10, 60_000);

const refused = (error: string) => NextResponse.json({ sent: false, configured: true, error }, { status: 429, headers: { "retry-after": "60" } });

/**
 * Emails one open invitation. The caller must hold the link's token and be allowed to read the
 * invitation, which row level security limits to people who manage that workspace's members.
 * Recipient, workspace and role come from the database, never from the request. Every attempt is
 * recorded in the outbox first, which prevents double sends and is what the limits count.
 */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
  const token = typeof body?.token === "string" && /^[0-9a-f]{64}$/.test(body.token) ? body.token : null;
  if (!token) return NextResponse.json({ error: "Invalid invitation" }, { status: 400 });
  const db = await createClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  if (!perPerson(auth.user.id)) return refused("Too many invitations at once. Wait a minute and try again.");
  const { data: invitation } = await db.from("workspace_invitations").select("*")
    .eq("token_hash", createHash("sha256").update(token).digest("hex")).maybeSingle();
  if (!invitation || invitation.accepted_at || invitation.revoked_at || invitation.expires_at < new Date().toISOString()) {
    return NextResponse.json({ error: "That invitation is not open" }, { status: 404 });
  }
  const admin = createAdminClient();
  // Without the secret key nothing could be recorded, limited or protected from being sent twice.
  if (!emailConfig().ready || !admin) return NextResponse.json({ sent: false, configured: false });
  if (invitation.email_sent_at && !invitation.email_error) return NextResponse.json({ sent: true, configured: true, already: true });

  const record = async (failure: string | null) => {
    await db.rpc("record_invitation_email", { p_invitation: invitation.id, p_error: failure });
    return NextResponse.json(failure ? { sent: false, configured: true, error: failure } : { sent: true, configured: true });
  };

  const address = invitation.email.toLowerCase();
  const blocked = await admin.from("email_suppressions").select("email").eq("email", address).maybeSingle();
  if (blocked.data) return record("The mail server refused this address earlier, so it is not emailed. Check the spelling, or share the link yourself.");
  const since = (ms: number) => new Date(Date.now() - ms).toISOString();
  const [workspaceCount, addressCount] = await Promise.all([
    admin.from("email_outbox").select("id", { count: "exact", head: true }).eq("kind", "invitation").eq("workspace_id", invitation.workspace_id).gte("created_at", since(3_600_000)),
    admin.from("email_outbox").select("id", { count: "exact", head: true }).eq("kind", "invitation").eq("to_email", invitation.email).gte("created_at", since(86_400_000)),
  ]);
  if (workspaceCount.error || addressCount.error) return NextResponse.json({ sent: false, configured: true, error: "Email tracking is unavailable, so nothing was sent" });
  if ((workspaceCount.count ?? 0) >= PER_WORKSPACE_HOUR) return refused("This workspace has sent many invitations in the last hour. Share the link yourself, or try later.");
  if ((addressCount.count ?? 0) >= PER_ADDRESS_DAY) return refused("That address has already been emailed several invitations today. Share the link yourself, or try tomorrow.");

  // The unique key lets exactly one request send; a failed attempt may be taken over after a pause.
  const dedupe = `invitation:${invitation.id}`;
  const row = { kind: "invitation", invitation_id: invitation.id, workspace_id: invitation.workspace_id, to_email: invitation.email, dedupe_key: dedupe, status: "sending", attempts: 1 };
  const created = await admin.from("email_outbox").insert(row);
  if (created.error) {
    if (created.error.code !== "23505") return NextResponse.json({ sent: false, configured: true, error: "Email tracking is unavailable, so nothing was sent" });
    const retried = await admin.from("email_outbox").update({ status: "sending", updated_at: new Date().toISOString() }).eq("dedupe_key", dedupe).eq("status", "failed").lt("updated_at", since(RETRY_AFTER_MS)).select("id");
    if (!retried.data?.length) return NextResponse.json({ sent: false, configured: true, error: "This invitation was tried a moment ago. Wait a minute before trying again." });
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
  await admin.from("email_outbox").update({ status: result.ok ? "accepted" : "failed", provider_id: result.ok ? result.id : null, error: result.ok ? null : result.error.slice(0, 300), updated_at: new Date().toISOString() }).eq("dedupe_key", dedupe);
  if (result.ok) await admin.from("workspace_invitations").update({ email_status: "accepted" }).eq("id", invitation.id);
  else if (result.code === "recipient") await refuseAddress(admin, address);
  return record(result.ok ? null : result.error);
}
