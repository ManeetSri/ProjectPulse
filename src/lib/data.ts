import "server-only";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import type { Viewer } from "./permissions";
import { createClient, getUser } from "./supabase/server";
import type { Member, Profile, Project, Role, Workspace } from "./types";

/** Throws on query errors so pages show the error boundary instead of silently empty data. */
export function unwrap<T>(result: { data: unknown; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}

/**
 * Reads every matching row. The API caps each response (1,000 rows by default), so anything
 * that totals or lists records pages through until nothing is left.
 */
export async function fetchAll<T>(query: () => { order: (column: string) => { range: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }> } }) {
  const rows: T[] = [];
  for (;;) {
    const page = unwrap<T[]>(await query().order("id").range(rows.length, rows.length + 999));
    if (page.length === 0) return rows;
    rows.push(...page);
  }
}

export const requireProfile = cache(async () => {
  const user = await getUser();
  if (!user) redirect("/login");
  const db = await createClient();
  const profile = unwrap<Profile | null>(await db.from("profiles").select("*").eq("id", user.id).maybeSingle());
  if (!profile) redirect("/login");
  return profile;
});

export const getMemberships = cache(async () => {
  const profile = await requireProfile();
  const db = await createClient();
  const rows = unwrap<{ role: Role; workspaces: Workspace }[]>(
    await db.from("workspace_members").select("role, workspaces!inner(*)").eq("user_id", profile.id));
  return rows.map((r) => ({ role: r.role, workspace: r.workspaces })).sort((a, b) => a.workspace.name.localeCompare(b.workspace.name));
});

export type WorkspaceContext = Viewer & {
  profile: Profile;
  members: Member[];
  memberships: { role: Role; workspace: { id: string; name: string; archived_at: string | null } }[];
};

/** Everything a workspace page needs about the viewer. RLS decides which rows come back. */
export const getWorkspace = cache(async (workspaceId: string): Promise<WorkspaceContext> => {
  const profile = await requireProfile();
  const memberships = await getMemberships();
  const current = memberships.find((m) => m.workspace.id === workspaceId);
  if (!current) notFound();
  const db = await createClient();
  const [projectsRes, membersRes] = await Promise.all([
    db.from("projects").select("*, project_members(user_id)").eq("workspace_id", workspaceId).order("name"),
    db.from("workspace_members").select("user_id, role, created_at, profiles!inner(full_name, email, job_title)").eq("workspace_id", workspaceId),
  ]);
  const projects = unwrap<(Project & { project_members: { user_id: string }[] })[]>(projectsRes)
    .map(({ project_members, ...p }) => ({ ...p, member_ids: project_members.map((m) => m.user_id) }));
  const members = unwrap<{ user_id: string; role: Role; created_at: string; profiles: { full_name: string; email: string; job_title: string } }[]>(membersRes)
    .map((m) => ({ user_id: m.user_id, role: m.role, created_at: m.created_at, name: m.profiles.full_name || m.profiles.email, email: m.profiles.email, job_title: m.profiles.job_title }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    userId: profile.id, profile, role: current.role, workspace: current.workspace, projects, members,
    memberships: memberships.map((m) => ({ role: m.role, workspace: { id: m.workspace.id, name: m.workspace.name, archived_at: m.workspace.archived_at } })),
  };
});
