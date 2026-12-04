import {
  Activity, BarChart3, Bug, CalendarDays, Download, FolderKanban, Inbox, LayoutDashboard, ListTodo, ListTree, MailPlus, ScrollText, Settings,
  ShieldCheck, Sparkles, SquareKanban, Timer, Trash2, UserCheck, Users, Video, type LucideIcon,
} from "lucide-react";
import { canVisit, type Section, type Viewer } from "@/lib/permissions";

export type NavItem = { path: Section; label: string; icon: LucideIcon };

/** Which entries appear follows the section rules in lib/permissions; each page applies the same rule on load. */
export const NAV: { label: string; items: NavItem[] }[] = [
  { label: "Overview", items: [
    { path: "overview", label: "Dashboard", icon: LayoutDashboard },
    { path: "my-work", label: "My work", icon: UserCheck },
    { path: "assistant", label: "AI assistant", icon: Sparkles },
  ] },
  { label: "Workspace", items: [
    { path: "projects", label: "Projects", icon: FolderKanban },
    { path: "requests", label: "Requests", icon: Inbox },
    { path: "team", label: "Members", icon: Users },
    { path: "invitations", label: "Invitations", icon: MailPlus },
  ] },
  { label: "Project management", items: [
    { path: "sprints", label: "Sprints", icon: Timer },
    { path: "tasks", label: "Tasks", icon: ListTodo },
    { path: "board", label: "Board", icon: SquareKanban },
    { path: "backlog", label: "Backlog", icon: ListTree },
    { path: "bugs", label: "Bugs", icon: Bug },
    { path: "meetings", label: "Meetings", icon: Video },
    { path: "calendar", label: "Calendar", icon: CalendarDays },
  ] },
  { label: "Insights", items: [
    { path: "reports", label: "Reports", icon: BarChart3 },
    { path: "activity", label: "Activity", icon: Activity },
    { path: "audit", label: "Audit logs", icon: ScrollText },
  ] },
  { label: "Administration", items: [
    { path: "settings", label: "Settings", icon: Settings },
    { path: "roles", label: "Roles & permissions", icon: ShieldCheck },
    { path: "export", label: "Data export", icon: Download },
    { path: "trash", label: "Trash", icon: Trash2 },
  ] },
];

export const visibleNav = (viewer: Viewer) =>
  NAV.map((g) => ({ ...g, items: g.items.filter((i) => canVisit(viewer, i.path)) })).filter((g) => g.items.length);

export const sectionLabel = (path: string) =>
  NAV.flatMap((g) => g.items).find((i) => i.path === path)?.label ?? ({ notifications: "Notifications" } as Record<string, string>)[path] ?? path;
