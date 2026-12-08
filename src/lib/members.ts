import "server-only";
import type { Invitation, RemovedMember } from "@/components/features/members";
import { unwrap, type WorkspaceContext } from "./data";
import { can } from "./permissions";
import { createClient } from "./supabase/server";

type Row = { user_id: string; role: string; deactivated_at: string; profiles: { full_name: string; email: string } | null };

/** People who were removed from the workspace. Show it only to those who manage membership. */
export async function loadRemoved(workspaceId: string): Promise<RemovedMember[]> {
  const db = await createClient();
  const rows = unwrap<Row[]>(await db.from("workspace_members").select("user_id, role, deactivated_at, profiles!workspace_members_user_id_fkey(full_name, email)").eq("workspace_id", workspaceId).not("deactivated_at", "is", null));
  return rows.map((r) => ({ user_id: r.user_id, role: r.role, deactivated_at: r.deactivated_at, name: r.profiles?.full_name || "Former member", email: r.profiles?.email ?? "" }));
}

/** Invitations and removed members, for people who manage membership. */
export async function loadMembership(ctx: WorkspaceContext) {
  if (!can(ctx, "workspace.manage_members")) return { invitations: [] as Invitation[], removed: [] as RemovedMember[] };
  const db = await createClient();
  const [invitations, removed] = await Promise.all([
    db.from("workspace_invitations").select("*").eq("workspace_id", ctx.workspace.id).order("created_at", { ascending: false }),
    loadRemoved(ctx.workspace.id),
  ]);
  return {
    // The token hash stays on the server; the browser only needs the listed fields.
    invitations: unwrap<(Invitation & { token_hash?: string })[]>(invitations).map((row) => { const i = { ...row }; delete i.token_hash; return i; }),
    removed,
  };
}
