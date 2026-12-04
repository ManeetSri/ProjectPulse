"use client";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { CLIENT_BUG_LABELS, workflow } from "@/lib/constants";
import type { WorkspaceContext } from "@/lib/data";
import { hasWorkspaceWideAccess, isClient } from "@/lib/permissions";
import type { Member, Project } from "@/lib/types";
import { AvatarImages, avatarUrl } from "./avatar";
import { Button } from "./ui";

const Ctx = createContext<WorkspaceContext | null>(null);

export function WorkspaceProvider({ value, children }: { value: WorkspaceContext; children: ReactNode }) {
  // Names shared by two people keep their initials, so a picture is never shown for the wrong person.
  const images = useMemo(() => Object.fromEntries(value.members
    .filter((m) => m.avatar_path && value.members.filter((x) => x.name === m.name).length === 1)
    .map((m) => [m.name, avatarUrl(m.user_id, m.avatar_path!)])), [value.members]);
  return <Ctx.Provider value={value}><AvatarImages.Provider value={images}>{children}</AvatarImages.Provider></Ctx.Provider>;
}

export function useWorkspace() {
  const value = useContext(Ctx);
  if (!value) throw new Error("WorkspaceProvider is missing");
  return value;
}

export function useLookups() {
  const ws = useWorkspace();
  return {
    ws,
    nameOf: (id: string | null | undefined) => (id ? ws.members.find((m) => m.user_id === id)?.name ?? "Former member" : null),
    projectOf: (id: string | null | undefined) => ws.projects.find((p) => p.id === id),
    flow: (projectId?: string | null) => {
      const named = workflow(ws.workspace.settings.workflow, ws.projects.find((p) => p.id === projectId)?.settings);
      return isClient(ws) ? { ...named, bugStatuses: named.bugStatuses.map((o) => ({ ...o, label: CLIENT_BUG_LABELS[o.value] ?? o.label })) } : named;
    },
  };
}

/** Who the project is open to (the database re-checks every operation). */
export const canOpen = (project: Project, m: Member) => hasWorkspaceWideAccess(m.role) || project.member_ids.includes(m.user_id);

/** The client on a project. The database allows one; older data may still hold several. */
export const clientsOf = (project: Project, members: Member[]) =>
  members.filter((m) => project.member_ids.includes(m.user_id) && (m.role === "client" || project.project_roles[m.user_id] === "client"));

/** Members who can be assigned work on a project. */
export function teamOf(ws: WorkspaceContext, projectId: string | null | undefined): Member[] {
  const project = ws.projects.find((p) => p.id === projectId);
  if (!project) return [];
  return ws.members.filter((m) => m.role !== "client" && canOpen(project, m));
}

export const choices = (members: Member[], none?: string) => [
  ...(none === undefined ? [] : [{ value: "", label: none }]),
  ...members.map((m) => ({ value: m.user_id, label: m.name })),
];

export function DialogButton({ label, variant, small, dialog, disabled, title }: {
  label: ReactNode; variant?: "primary" | "secondary" | "ghost" | "danger"; small?: boolean; disabled?: boolean; title?: string;
  dialog: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={variant} small={small} disabled={disabled} title={title} onClick={() => setOpen(true)}>{label}</Button>
      {open && dialog(() => setOpen(false))}
    </>
  );
}
