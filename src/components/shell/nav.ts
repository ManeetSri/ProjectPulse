import {
  Activity, BarChart3, Bell, Bug, CalendarDays, Download, FolderKanban, Inbox, LayoutDashboard, ListTodo, ListTree, MailPlus, ScrollText, Settings,
  ShieldCheck, Sparkles, SquareKanban, Timer, Trash2, Users, Video, type LucideIcon,
} from "lucide-react";
import { canVisit, isClient, type Section, type Viewer } from "@/lib/permissions";

type Tab = { path: Section; label: string };
/** One line of the menu. Its pages show as tabs on top when there is more than one. */
export type NavItem = {
  label: string; icon: LucideIcon; tabs: Tab[];
  /** Other addresses that belong to this entry and keep it lit. */
  also?: string[];
};

const HOME: NavItem = { label: "Home", icon: LayoutDashboard, tabs: [{ path: "overview", label: "Home" }], also: ["my-work", "notifications"] };
const PROJECTS: NavItem = { label: "Projects", icon: FolderKanban, tabs: [{ path: "projects", label: "Projects" }], also: ["shared"] };
const REQUESTS: NavItem = { label: "Requests", icon: Inbox, tabs: [{ path: "requests", label: "Requests" }] };
const MEETINGS: NavItem = { label: "Meetings", icon: Video, tabs: [{ path: "meetings", label: "Meetings" }], also: ["calendar", "meeting-requests"] };

const TEAM_MENU: NavItem[] = [
  HOME,
  { label: "Work", icon: ListTodo, tabs: [{ path: "tasks", label: "Tasks" }, { path: "bugs", label: "Bugs" }, { path: "sprints", label: "Sprints" }], also: ["board", "backlog"] },
  PROJECTS,
  MEETINGS,
  REQUESTS,
  { label: "People", icon: Users, tabs: [{ path: "team", label: "Members" }, { path: "invitations", label: "Invitations" }, { path: "roles", label: "Roles" }] },
  { label: "Reports", icon: BarChart3, tabs: [{ path: "reports", label: "Reports" }, { path: "activity", label: "Activity" }] },
];
const CLIENT_MENU: NavItem[] = [HOME, PROJECTS, REQUESTS, { label: "Problems", icon: Bug, tabs: [{ path: "bugs", label: "Problems" }] }, MEETINGS];

const SETTINGS: NavItem = {
  label: "Settings", icon: Settings,
  tabs: [{ path: "settings", label: "Settings" }, { path: "export", label: "Data export" }, { path: "audit", label: "Security history" }, { path: "trash", label: "Trash" }],
};

/** How many entries the bar at the bottom of a phone holds, before "More". */
export const BAR_SIZE = 4;

/** What a viewer may open from an entry. Pages apply the same rule themselves on load. */
const offered = (viewer: Viewer, item: NavItem): NavItem => ({ ...item, tabs: item.tabs.filter((t) => canVisit(viewer, t.path)) });

/** The menu, without Settings, which sits apart at the bottom. */
export const visibleNav = (viewer: Viewer): NavItem[] =>
  (isClient(viewer) ? CLIENT_MENU : TEAM_MENU).map((item) => offered(viewer, item)).filter((item) => item.tabs.length);
export const settingsNav = (viewer: Viewer): NavItem => offered(viewer, SETTINGS);

/** The entry an address belongs to. `section` is the first part of the address inside a workspace. */
export const entryFor = (viewer: Viewer, section: string): NavItem | undefined =>
  [...visibleNav(viewer), settingsNav(viewer)].find((item) => item.tabs.some((t) => t.path === section) || item.also?.includes(section));

/** AI help is offered only once it is set up and switched on; until then it is a dead end. */
export const offersAI = (viewer: Viewer) => canVisit(viewer, "assistant") && (!viewer.ai || (viewer.ai.configured && viewer.ai.enabled));

type Destination = { section: Section; /** Address inside the workspace. */ to: string; label: string; icon: LucideIcon; /** Other words people look for it by, older names included. */ words: string };

const DESTINATIONS: Destination[] = [
  { section: "overview", to: "overview", label: "Home", icon: LayoutDashboard, words: "dashboard my work" },
  { section: "tasks", to: "tasks", label: "Tasks", icon: ListTodo, words: "work to do" },
  { section: "board", to: "tasks?layout=board", label: "Board", icon: SquareKanban, words: "kanban columns" },
  { section: "backlog", to: "tasks?scope=backlog", label: "Not planned yet", icon: ListTree, words: "backlog" },
  { section: "bugs", to: "bugs", label: "Bugs", icon: Bug, words: "problems issues bug tracker" },
  { section: "sprints", to: "sprints", label: "Sprints", icon: Timer, words: "iterations" },
  { section: "projects", to: "projects", label: "Projects", icon: FolderKanban, words: "" },
  { section: "meetings", to: "meetings", label: "Meetings", icon: Video, words: "zoom calls" },
  { section: "calendar", to: "meetings?view=calendar", label: "Calendar", icon: CalendarDays, words: "agenda schedule" },
  { section: "requests", to: "requests", label: "Requests", icon: Inbox, words: "client asks" },
  { section: "team", to: "team", label: "Members", icon: Users, words: "people team" },
  { section: "invitations", to: "invitations", label: "Invitations", icon: MailPlus, words: "invite people" },
  { section: "roles", to: "roles", label: "Roles and permissions", icon: ShieldCheck, words: "people access" },
  { section: "reports", to: "reports", label: "Reports", icon: BarChart3, words: "charts figures" },
  { section: "activity", to: "activity", label: "Activity", icon: Activity, words: "history" },
  { section: "settings", to: "settings", label: "Settings", icon: Settings, words: "account preferences notifications" },
  { section: "export", to: "export", label: "Data export", icon: Download, words: "download backup" },
  { section: "audit", to: "audit", label: "Security history", icon: ScrollText, words: "audit logs" },
  { section: "trash", to: "trash", label: "Trash", icon: Trash2, words: "deleted recovery restore" },
  { section: "notifications", to: "notifications", label: "Notifications", icon: Bell, words: "alerts" },
  { section: "assistant", to: "assistant", label: "AI assistant", icon: Sparkles, words: "gemini draft" },
];

/** Everywhere the viewer can jump to from search. */
export const destinations = (viewer: Viewer): Destination[] =>
  DESTINATIONS.filter((d) => (d.section === "assistant" ? offersAI(viewer) : canVisit(viewer, d.section)))
    .map((d) => (d.section === "bugs" && isClient(viewer) ? { ...d, label: "Problems" } : d));

/** The name of a page, for the trail above it. */
export function sectionLabel(viewer: Viewer, section: string): string {
  const alias: Record<string, string> = { "my-work": "Home", board: "Tasks", backlog: "Tasks", calendar: "Meetings", "meeting-requests": "Meetings", shared: "Shared work", team: "People" };
  return alias[section] ?? destinations(viewer).find((d) => d.section === section)?.label ?? section;
}
