import {
  Activity, BarChart3, Bug, CalendarDays, Download, FolderKanban, LayoutDashboard, ListTodo, ListTree, MailPlus, ScrollText, Settings,
  ShieldCheck, SquareKanban, Timer, Trash2, UserCheck, Users, Video, type LucideIcon,
} from "lucide-react";
import { can, canSeeAudit, isTeam, type Viewer } from "@/lib/permissions";

export type NavItem = { path: string; label: string; icon: LucideIcon; show?: (v: Viewer) => boolean };

/** Which entries appear is decided by the permissions the database returned; pages re-check on load. */
export const NAV: { label: string; items: NavItem[] }[] = [
  { label: "Overview", items: [
    { path: "overview", label: "Dashboard", icon: LayoutDashboard },
    { path: "my-work", label: "My work", icon: UserCheck },
  ] },
  { label: "Workspace", items: [
    { path: "projects", label: "Projects", icon: FolderKanban },
    { path: "team", label: "Members", icon: Users },
    { path: "invitations", label: "Invitations", icon: MailPlus, show: (v) => can(v, "workspace.manage_members") },
  ] },
  { label: "Project management", items: [
    { path: "sprints", label: "Sprints", icon: Timer, show: isTeam },
    { path: "tasks", label: "Tasks", icon: ListTodo, show: isTeam },
    { path: "board", label: "Board", icon: SquareKanban, show: isTeam },
    { path: "backlog", label: "Backlog", icon: ListTree, show: isTeam },
    { path: "bugs", label: "Bugs", icon: Bug },
    { path: "meetings", label: "Meetings", icon: Video },
    { path: "calendar", label: "Calendar", icon: CalendarDays },
  ] },
  { label: "Insights", items: [
    { path: "reports", label: "Reports", icon: BarChart3, show: isTeam },
    { path: "activity", label: "Activity", icon: Activity, show: isTeam },
    { path: "audit", label: "Audit logs", icon: ScrollText, show: canSeeAudit },
  ] },
  { label: "Administration", items: [
    { path: "settings", label: "Settings", icon: Settings },
    { path: "roles", label: "Roles & permissions", icon: ShieldCheck, show: isTeam },
    { path: "export", label: "Data export", icon: Download, show: (v) => can(v, "workspace.export") },
    { path: "trash", label: "Trash", icon: Trash2, show: isTeam },
  ] },
];

export const visibleNav = (viewer: Viewer) =>
  NAV.map((g) => ({ ...g, items: g.items.filter((i) => i.show?.(viewer) ?? true) })).filter((g) => g.items.length);

export const sectionLabel = (path: string) =>
  NAV.flatMap((g) => g.items).find((i) => i.path === path)?.label ?? ({ notifications: "Notifications" } as Record<string, string>)[path] ?? path;
