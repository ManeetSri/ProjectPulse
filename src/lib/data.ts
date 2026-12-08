import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { aiConfig } from "./ai/server";
import { isUuid } from "./ids";
import type { Viewer } from "./permissions";
import { createClient, getUser } from "./supabase/server";
import type { Member, Profile, Project, Role, Workspace } from "./types";

/** Throws on query errors so pages show the error boundary instead of silently empty data. */
export function unwrap<T>(result: { data: unknown; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}

/**
 * Starts a page's own queries without waiting for the workspace checks to finish. Row Level
 * Security applies to those queries regardless, and a visitor without access is still redirected.
 */
export async function withWorkspace<T>(workspaceId: string, load: () => Promise<T>) {
  if (!isUuid(workspaceId)) await getWorkspace(workspaceId);
  return Promise.all([getWorkspace(workspaceId), load()]);
}

/**
 * Reads every matching row. The API caps each response (1,000 rows by default), so anything
 * that totals or lists records pages through until nothing is left.
 */
export async function fetchAll<T>(query: () => { order: (column: string) => { range: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }> } }) {
  const rows: T[] = [];
  for (;;) {
    const page = unwrap<T[]>(await query().order("id").range(rows.length, rows.length + PAGE - 1));
    rows.push(...page);
    // A short page is the last one, so most lists need a single request.
    if (page.length < PAGE) return rows;
  }
}
/** Looks up many ids a hundred at a time (to keep request addresses short), all batches at once. */
export async function inBatches<T>(ids: string[], load: (batch: string[]) => Promise<T[]>) {
  const batches = Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ids.slice(i * 100, (i + 1) * 100));
  return (await Promise.all(batches.map(load))).flat();
}

/** Kept below the API's own cap (1,000 rows by default) so a short page always means the end. */
const PAGE = 500;

export const requireProfile = cache(async () => {
  const user = await getUser();
  if (!user) redirect("/login");
  const db = await createClient();
  const profile = unwrap<Profile | null>(await db.from("profiles").select("*").eq("id", user.id).maybeSingle());
  if (!profile) redirect("/login");
  return profile;
});

export const getMemberships = cache(async () => {
  const user = await getUser();
  if (!user) redirect("/login");
  const db = await createClient();
  const rows = unwrap<{ role: Role; workspaces: Workspace }[]>(
    await db.from("workspace_members").select("role, workspaces!inner(*)").eq("user_id", user.id).is("deactivated_at", null));
  return rows.map((r) => ({ role: r.role, workspace: r.workspaces })).sort((a, b) => a.workspace.name.localeCompare(b.workspace.name));
});

export type MembershipSummary = { role: Role; workspace: { id: string; name: string; logo_path: string; archived_at: string | null } };

export type WorkspaceContext = Viewer & {
  profile: Profile;
  /** False until the newest database migrations have been applied. */
  upToDate: boolean;
  /** Whether a client can be given the whole workspace (database update 28). */
  clientLevels: boolean;
  /** Whether a sprint can cover several projects (database update 29). */
  sharedSprints: boolean;
  /** Projects the viewer may read about but is not on. Their work is not visible. */
  otherProjects: Project[];
  mayCreateWorkspace: boolean;
  /** Whether AI help can be offered: set up on this server, and switched on for this workspace. */
  ai: { configured: boolean; enabled: boolean };
  members: Member[];
  memberships: MembershipSummary[];
};

type Access = { role: Role; permissions: string[]; projects: Record<string, string[]> };
type ProjectRow = Project & { project_members: { user_id: string; project_role: string | null }[] };
type MemberRow = { user_id: string; role: Role; created_at: string; profiles: { full_name: string; email: string; job_title: string; avatar_path?: string } };

/**
 * Everything a workspace page needs about the viewer. Membership and permissions are asked of
 * the database on every request; a removed or unauthorised visitor is sent to their workspace list.
 */
export const getWorkspace = cache(async (workspaceId: string): Promise<WorkspaceContext> => {
  if (!isUuid(workspaceId)) redirect("/workspaces?notice=no-access");
  const db = await createClient();
  // Asked together: Row Level Security returns nothing for a workspace the viewer is not in,
  // and the membership check below still turns them away before anything is shown.
  const [profile, memberships, accessRes, projectsRes, membersRes, activityRes, createRes, aiRes, wideRes, sharedRes] = await Promise.all([
    requireProfile(),
    getMemberships(),
    db.rpc("my_access", { p_workspace: workspaceId }),
    db.from("projects").select("*, project_members(user_id, project_role)").eq("workspace_id", workspaceId).order("name"),
    db.from("workspace_members").select("user_id, role, created_at, profiles!workspace_members_user_id_fkey!inner(*)").eq("workspace_id", workspaceId).is("deactivated_at", null),
    db.from("member_activity").select("user_id, last_active_at").eq("workspace_id", workspaceId),
    db.rpc("can_create_workspace"),
    db.rpc("ai_status", { p_workspace: workspaceId }),
    // Asked on its own, so a database without update 28 only loses the choice.
    db.from("workspace_members").select("user_id").eq("workspace_id", workspaceId).eq("client_all_projects", true),
    db.from("sprints").select("group_id").eq("workspace_id", workspaceId).limit(1),
  ]);
  const current = memberships.find((m) => m.workspace.id === workspaceId);
  const access = unwrap<Access | null>(accessRes);
  if (!current || !access) redirect("/workspaces?notice=no-access");
  const readable = unwrap<ProjectRow[]>(projectsRes).map(({ project_members, ...p }) => ({
    ...p, member_ids: project_members.map((m) => m.user_id), project_roles: Object.fromEntries(project_members.map((m) => [m.user_id, m.project_role])),
  }));
  // Working lists, selectors and totals only ever include projects the viewer holds permissions on.
  const projects = readable.filter((p) => access.projects[p.id]);
  const otherProjects = readable.filter((p) => !access.projects[p.id]);
  const members = unwrap<MemberRow[]>(membersRes)
    .map((m) => ({
      user_id: m.user_id, role: m.role, created_at: m.created_at, name: m.profiles.full_name || m.profiles.email, email: m.profiles.email, job_title: m.profiles.job_title,
      avatar_path: m.profiles.avatar_path || undefined, last_active_at: activityRes.data?.find((a) => a.user_id === m.user_id)?.last_active_at as string | undefined,
      all_projects: wideRes.data?.some((w) => w.user_id === m.user_id) || undefined,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    userId: profile.id, profile, upToDate: !activityRes.error, clientLevels: !wideRes.error, sharedSprints: !sharedRes.error, role: access.role, workspace: current.workspace, projects, otherProjects, members,
    mayCreateWorkspace: createRes.data === true,
    ai: { configured: aiConfig().ready, enabled: (aiRes.data as { enabled?: boolean } | null)?.enabled === true },
    permissions: access.permissions, projectPermissions: access.projects,
    memberships: memberships.map((m) => ({ role: m.role, workspace: { id: m.workspace.id, name: m.workspace.name, logo_path: m.workspace.logo_path, archived_at: m.workspace.archived_at } })),
  };
});
