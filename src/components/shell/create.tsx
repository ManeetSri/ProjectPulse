"use client";
import { Bug, Building2, CalendarPlus, CheckSquare, FolderPlus, Inbox, Plus, Timer, UserPlus, type LucideIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { can, canAny, canCreateProject, canCreateTask, canManageSprints, canp, canReportBug, canRequestMeeting, canScheduleMeeting, isWritable } from "@/lib/permissions";
import { BugDialog } from "../dialogs/bug-dialog";
import { MeetingDialog } from "../dialogs/meeting-dialog";
import { MeetingRequestDialog } from "../dialogs/meeting-request-dialog";
import { RequestDialog } from "../dialogs/request-dialog";
import { ProjectDialog } from "../dialogs/project-dialog";
import { TaskDialog } from "../dialogs/task-dialog";
import { Menu, Popover } from "../menu";
import { Opening } from "../opening";
import { buttonClass } from "../ui";
import { useWorkspace } from "../workspace-context";

// These live beside whole screens, so they are fetched only when someone starts one.
const InviteDialog = dynamic(() => import("../features/members").then((m) => m.InviteDialog), { loading: Opening });
const SprintDialog = dynamic(() => import("../features/sprints").then((m) => m.SprintDialog), { loading: Opening });
const WorkspaceDialog = dynamic(() => import("../workspaces").then((m) => m.WorkspaceDialog), { loading: Opening });

export type CreateKind = "task" | "bug" | "meeting" | "project" | "sprint" | "invite" | "request" | "ask" | "workspace";
export type CreateItem = { kind: CreateKind; label: string; icon: LucideIcon };
const Ctx = createContext<{ items: CreateItem[]; create: (kind: CreateKind) => void }>({ items: [], create: () => {} });
export const useCreate = () => useContext(Ctx);

/** One place that opens every creation flow, offered only where the viewer's permissions allow it. */
export function CreateProvider({ children }: { children: ReactNode }) {
  const ws = useWorkspace();
  const [open, setOpen] = useState<CreateKind | null>(null);
  const items = useMemo(() => ([
    { kind: "task", label: "New task", icon: CheckSquare, ok: canCreateTask(ws) },
    { kind: "bug", label: "Report bug", icon: Bug, ok: canReportBug(ws) },
    { kind: "meeting", label: "Schedule meeting", icon: CalendarPlus, ok: canScheduleMeeting(ws) },
    { kind: "ask", label: "Request meeting", icon: CalendarPlus, ok: !canScheduleMeeting(ws) && canRequestMeeting(ws) },
    { kind: "sprint", label: "New sprint", icon: Timer, ok: ws.projects.some((p) => canManageSprints(ws, p.id)) },
    { kind: "project", label: "New project", icon: FolderPlus, ok: canCreateProject(ws) },
    { kind: "invite", label: "Invite member", icon: UserPlus, ok: isWritable(ws) && can(ws, "workspace.manage_members") },
    { kind: "request", label: "New request", icon: Inbox, ok: !can(ws, "client_request.review") && isWritable(ws) && canAny(ws, "client_request.create") },
    { kind: "workspace", label: "New workspace", icon: Building2, ok: ws.mayCreateWorkspace },
  ] as (CreateItem & { ok: boolean })[]).filter((i) => i.ok), [ws]);
  const close = () => setOpen(null);
  // Started from inside a project, a new item is for that project, if the viewer may add it there.
  const [, , , section, record] = usePathname().split("/");
  const here = section === "projects" && ws.projects.some((p) => p.id === record) ? record : undefined;
  const there = (may: (projectId: string) => boolean) => (here && may(here) ? here : undefined);
  const task = there((id) => canCreateTask(ws, id));
  return (
    <Ctx.Provider value={{ items, create: setOpen }}>
      {children}
      {open === "task" && <TaskDialog defaults={task ? { project_id: task } : undefined} onClose={close} />}
      {open === "bug" && <BugDialog projectId={there((id) => canReportBug(ws, id))} onClose={close} />}
      {open === "meeting" && <MeetingDialog projectId={there((id) => canp(ws, id, "meeting.create"))} onClose={close} />}
      {open === "ask" && <MeetingRequestDialog projectId={there((id) => canRequestMeeting(ws, id))} onClose={close} />}
      {open === "project" && <ProjectDialog onClose={close} />}
      {open === "sprint" && <SprintDialog onClose={close} />}
      {open === "invite" && <InviteDialog onClose={close} />}
      {open === "request" && <RequestDialog projectId={there((id) => canp(ws, id, "client_request.create"))} onClose={close} />}
      {open === "workspace" && <WorkspaceDialog ai={ws.ai.configured} onClose={close} />}
    </Ctx.Provider>
  );
}

export function CreateMenu() {
  const { items, create } = useCreate();
  const ws = useWorkspace();
  // A button that vanishes leaves people looking for it; this one says why there is nothing to add.
  if (!items.length) {
    return (
      <Popover label="Create" width={240} triggerClass={`${buttonClass("secondary", true)} !px-2 sm:!px-2.5 pointer-coarse:min-w-11`} trigger={<><Plus size={15} aria-hidden /><span className="hidden sm:inline">New</span></>}>
        {() => <p className="p-3 text-sm text-muted">{ws.workspace.archived_at ? "This workspace is archived, so nothing can be added." : "There is nothing you can add yet. Ask your workspace admin to put you on a project."}</p>}
      </Popover>
    );
  }
  return (
    <Menu label="Create" width={210} triggerClass={`${buttonClass("primary", true)} !px-2 sm:!px-2.5 pointer-coarse:min-w-11`}
      trigger={<><Plus size={15} aria-hidden /><span className="hidden sm:inline">New</span></>}
      items={items.flatMap((i) => [...(i.kind === "workspace" && items.length > 1 ? [{ type: "separator" as const }] : []), { label: i.label, icon: i.icon, onSelect: () => create(i.kind) }])} />
  );
}
