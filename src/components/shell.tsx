"use client";
import clsx from "clsx";
import {
  BarChart3, Bell, Bug, CalendarDays, Check, CheckSquare, ChevronsLeft, ChevronsRight, ChevronsUpDown, Download, FolderKanban, Home,
  LayoutDashboard, LayoutGrid, LogOut, Menu, Plus, ScrollText, Search, Settings, Timer, Trash2, Users, X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { timeAgo } from "@/lib/format";
import { optionOf, ROLES } from "@/lib/constants";
import { can, canCreateProject, canCreateTask, canReportBug, canScheduleMeeting, canSeeAudit, isClient, isTeam, type Viewer } from "@/lib/permissions";
import { supabase } from "@/lib/supabase/client";
import type { Notification } from "@/lib/types";
import { BugDialog } from "./dialogs/bug-dialog";
import { MeetingDialog } from "./dialogs/meeting-dialog";
import { ProjectDialog } from "./dialogs/project-dialog";
import { TaskDialog } from "./dialogs/task-dialog";
import { Modal } from "./feedback";
import { Avatar, Button } from "./ui";
import { useWorkspace } from "./workspace-context";
import { WorkspaceLogo } from "./workspace-logo";
import { WorkspaceDialog } from "./workspaces";

const NAV: { path: string; label: string; icon: typeof Home; team?: boolean; show?: (v: Viewer) => boolean }[] = [
  { path: "overview", label: "Overview", icon: LayoutDashboard },
  { path: "my-work", label: "My Workspace", icon: Home },
  { path: "projects", label: "Projects", icon: FolderKanban },
  { path: "sprints", label: "Sprint Planning", icon: Timer, team: true },
  { path: "board", label: "Task Board", icon: CheckSquare, team: true },
  { path: "bugs", label: "Bug Tracker", icon: Bug },
  { path: "meetings", label: "Meetings & Calendar", icon: CalendarDays },
  { path: "reports", label: "Reports & Analytics", icon: BarChart3, team: true },
  { path: "team", label: "Team Members", icon: Users },
  { path: "audit", label: "Audit Logs", icon: ScrollText, show: canSeeAudit },
  { path: "trash", label: "Trash", icon: Trash2, show: isTeam },
  { path: "export", label: "Data Export", icon: Download, show: (v: Viewer) => can(v, "workspace.export") },
  { path: "settings", label: "Settings", icon: Settings },
];

/** Closes a popover when the user clicks elsewhere or presses Escape. */
function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open, close]);
  return ref;
}

function Popover({ button, label, children, wide, onOpen }: { button: ReactNode; label: string; children: (close: () => void) => ReactNode; wide?: boolean; onOpen?: () => void }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss(open, close);
  return (
    <div className="sm:relative" ref={ref}>
      <button type="button" aria-label={label} aria-expanded={open} onClick={() => { if (!open) onOpen?.(); setOpen(!open); }} className="flex items-center gap-1.5 rounded-lg p-2 hover:bg-surface-2">{button}</button>
      {open && (
        <div className={clsx("card absolute right-2 z-30 mt-1 max-w-[calc(100vw-1rem)] overflow-hidden shadow-lg sm:right-0", wide ? "w-96" : "w-56")}>
          {children(close)}
        </div>
      )}
    </div>
  );
}

const menuItem = "block w-full px-4 py-2 text-left text-sm hover:bg-surface-2";

/** Current workspace with logo, a searchable list of the others, and workspace actions. */
function WorkspaceSwitcher({ compact }: { compact: boolean }) {
  const ws = useWorkspace();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [term, setTerm] = useState("");
  const close = useCallback(() => { setOpen(false); setTerm(""); }, []);
  const ref = useDismiss(open, close);
  const current = ws.workspace;
  const list = ws.memberships.filter((m) => m.workspace.name.toLowerCase().includes(term.trim().toLowerCase()));
  const go = (id: string) => { close(); if (id !== current.id) router.push(`/w/${id}/overview`); };
  const item = "flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-surface-2";
  return (
    <div className="relative" ref={ref}>
      <button type="button" aria-haspopup="listbox" aria-expanded={open} aria-label={`Workspace: ${current.name}. Switch workspace`} onClick={() => setOpen(!open)}
        className={clsx("flex w-full items-center gap-2 rounded-lg border border-white/10 bg-sidebar-active p-1.5 text-left text-white", compact && "justify-center")}>
        <WorkspaceLogo workspace={current} />
        {!compact && <><span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{current.name}</span><span className="block truncate text-[11px] text-sidebar-text">{optionOf(ROLES, ws.role).label}</span></span><ChevronsUpDown size={14} className="shrink-0" /></>}
      </button>
      {open && (
        <div className="card absolute top-full left-0 z-40 mt-1 w-64 overflow-hidden text-ink shadow-xl">
          <div className="border-b border-line p-2"><input autoFocus aria-label="Search workspaces" className="control" placeholder="Search workspaces" value={term}
            onChange={(e) => setTerm(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && list[0]) go(list[0].workspace.id); }} /></div>
          <ul role="listbox" aria-label="Workspaces" className="max-h-72 overflow-y-auto py-1">
            {list.map((m) => (
              <li key={m.workspace.id} role="option" aria-selected={m.workspace.id === current.id}>
                <button type="button" className={item} onClick={() => go(m.workspace.id)}>
                  <WorkspaceLogo workspace={m.workspace} size={24} />
                  <span className="min-w-0 flex-1"><span className="block truncate">{m.workspace.name}</span><span className="block text-xs text-muted">{optionOf(ROLES, m.role).label}{m.workspace.archived_at ? " · archived" : ""}</span></span>
                  {m.workspace.id === current.id && <Check size={15} className="shrink-0 text-accent-text" aria-label="Current workspace" />}
                </button>
              </li>
            ))}
            {list.length === 0 && <li className="px-3 py-2 text-sm text-muted">No workspace matches.</li>}
          </ul>
          <div className="border-t border-line py-1">
            <button type="button" className={item} onClick={() => { close(); setCreating(true); }}><Plus size={15} />Create new workspace</button>
            {(can(ws, "workspace.update") || can(ws, "workspace.archive")) && <Link href={`/w/${current.id}/settings?tab=workspace`} onClick={close} className={item}><Settings size={15} />Manage this workspace</Link>}
            <Link href="/workspaces" onClick={close} className={item}><LayoutGrid size={15} />All workspaces</Link>
          </div>
        </div>
      )}
      {creating && <WorkspaceDialog onClose={() => setCreating(false)} />}
    </div>
  );
}

function Notifications({ initialUnread }: { initialUnread: number }) {
  const ws = useWorkspace();
  const router = useRouter();
  const [unread, setUnread] = useState(initialUnread);
  const [items, setItems] = useState<Notification[] | null>(null);
  useEffect(() => setUnread(initialUnread), [initialUnread]);

  const count = useCallback(async () => {
    const db = supabase();
    // Someone removed while a page is open is moved off it at the next check.
    const access = await db.rpc("my_access", { p_workspace: ws.workspace.id });
    if (!access.error && access.data === null) { router.push("/workspaces?notice=no-access"); return; }
    const { count: n } = await db.from("notifications").select("id", { count: "exact", head: true }).eq("workspace_id", ws.workspace.id).is("read_at", null);
    if (n !== null) setUnread(n);
  }, [ws.workspace.id, router]);
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) void count(); }, 60_000);
    return () => clearInterval(timer);
  }, [count]);

  const load = async () => {
    const { data } = await supabase().from("notifications").select("*").eq("workspace_id", ws.workspace.id).order("created_at", { ascending: false }).limit(12);
    setItems((data ?? []) as Notification[]);
    void count();
  };
  const markRead = async (id?: string) => {
    let q = supabase().from("notifications").update({ read_at: new Date().toISOString() }).eq("workspace_id", ws.workspace.id).is("read_at", null);
    if (id) q = q.eq("id", id);
    await q;
    await load();
    router.refresh();
  };

  return (
    <Popover wide label={`Notifications, ${unread} unread`} onOpen={() => void load()} button={
      <span className="relative">
        <Bell size={18} />
        {unread > 0 && <span className="absolute -top-1.5 -right-1.5 min-w-4 rounded-full bg-danger px-1 text-center text-[10px] leading-4 font-semibold text-white">{unread > 99 ? "99+" : unread}</span>}
      </span>
    }>
      {(close) => (
        <>
          <div className="flex items-center justify-between border-b border-line px-4 py-2">
            <p className="text-sm font-semibold">Notifications</p>
            <Button variant="ghost" small disabled={unread === 0} onClick={() => void markRead()}>Mark all read</Button>
          </div>
          <div className="max-h-96 overflow-y-auto">
            {items === null && <p className="p-4 text-sm text-muted">Loading…</p>}
            {items?.length === 0 && <p className="p-4 text-sm text-muted">You&apos;re all caught up.</p>}
            {items?.map((n) => (
              <Link key={n.id} href={n.link || `/w/${ws.workspace.id}/notifications`} onClick={() => { close(); if (!n.read_at) void markRead(n.id); }}
                className="block border-b border-line px-4 py-2.5 last:border-0 hover:bg-surface-2">
                <p className={clsx("text-sm", !n.read_at && "font-semibold")}>{!n.read_at && <span className="mr-1.5 inline-block size-1.5 rounded-full bg-accent align-middle" />}{n.title}</p>
                {n.body && <p className="truncate text-xs text-muted">{n.body}</p>}
                <p className="text-xs text-muted">{timeAgo(n.created_at)}</p>
              </Link>
            ))}
          </div>
          <Link href={`/w/${ws.workspace.id}/notifications`} onClick={close} className={clsx(menuItem, "border-t border-line text-center font-medium text-accent-text")}>View all</Link>
        </>
      )}
    </Popover>
  );
}

type Hit = { id: string; label: string; kind: string; href: string };

function GlobalSearch() {
  const ws = useWorkspace();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen(true); } };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);

  useEffect(() => {
    // Strip characters that have meaning inside a PostgREST filter expression.
    const q = term.replace(/[,()*%\\:"]/g, " ").trim();
    if (!open || q.length < 2) { setHits(null); return; }
    let live = true;
    const timer = setTimeout(async () => {
      const db = supabase(), base = `/w/${ws.workspace.id}`, id = ws.workspace.id;
      const [tasks, bugs, meetings] = await Promise.all([
        db.from("tasks").select("id, key, title").eq("workspace_id", id).or(`title.ilike.%${q}%,key.ilike.%${q}%`).limit(8),
        db.from("bugs").select("id, key, title").eq("workspace_id", id).or(`title.ilike.%${q}%,key.ilike.%${q}%`).limit(8),
        db.from("meetings").select("id, title").eq("workspace_id", id).ilike("title", `%${q}%`).limit(5),
      ]);
      if (!live) return;
      const lower = q.toLowerCase();
      setHits([
        ...ws.projects.filter((p) => `${p.name} ${p.key}`.toLowerCase().includes(lower)).map((p) => ({ id: p.id, kind: "Project", label: p.name, href: `${base}/projects/${p.id}` })),
        ...(tasks.data ?? []).map((t) => ({ id: t.id, kind: "Task", label: `${t.key} ${t.title}`, href: `${base}/tasks/${t.id}` })),
        ...(bugs.data ?? []).map((b) => ({ id: b.id, kind: "Bug", label: `${b.key} ${b.title}`, href: `${base}/bugs/${b.id}` })),
        ...(meetings.data ?? []).map((m) => ({ id: m.id, kind: "Meeting", label: m.title, href: `${base}/meetings/${m.id}` })),
      ]);
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [term, open, ws]);

  const go = (href: string) => { setOpen(false); setTerm(""); router.push(href); };

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label="Search" className="flex items-center gap-2 rounded-lg p-2 text-sm text-muted hover:bg-surface-2 md:w-72 md:border md:border-line md:px-3 md:py-1.5">
        <Search size={16} /><span className="hidden md:inline">Search this workspace</span><kbd className="ml-auto hidden rounded border border-line px-1 text-[10px] md:inline">⌘K</kbd>
      </button>
      {open && (
        <Modal title="Search" onClose={() => setOpen(false)}>
          <input autoFocus className="control" placeholder="Search projects, tasks, bugs and meetings" value={term} onChange={(e) => setTerm(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && hits?.[0]) go(hits[0].href); }} />
          <div className="mt-3 min-h-24">
            {hits === null && <p className="text-sm text-muted">Type at least two characters.</p>}
            {hits?.length === 0 && <p className="text-sm text-muted">No matches.</p>}
            {hits?.map((h) => (
              <button key={h.kind + h.id} type="button" onClick={() => go(h.href)} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm hover:bg-surface-2">
                <span className="w-16 shrink-0 text-xs text-muted">{h.kind}</span><span className="truncate">{h.label}</span>
              </button>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}

function QuickCreate() {
  const ws = useWorkspace();
  const [dialog, setDialog] = useState<"task" | "bug" | "meeting" | "project" | null>(null);
  const items = ([
    ["task", "New task", canCreateTask(ws)], ["bug", "Report bug", canReportBug(ws)],
    ["meeting", "Schedule meeting", canScheduleMeeting(ws)], ["project", "New project", canCreateProject(ws)],
  ] as const).filter((i) => i[2]);
  const close = () => setDialog(null);
  if (!items.length) return null;
  return (
    <>
      <Popover label="Quick create" button={<span className="flex items-center gap-1 text-sm font-medium"><Plus size={18} /><span className="hidden sm:inline">Create</span></span>}>
        {(done) => <div className="py-1">{items.map(([key, label]) => <button key={key} type="button" className={menuItem} onClick={() => { done(); setDialog(key); }}>{label}</button>)}</div>}
      </Popover>
      {dialog === "task" && <TaskDialog onClose={close} />}
      {dialog === "bug" && <BugDialog onClose={close} />}
      {dialog === "meeting" && <MeetingDialog onClose={close} />}
      {dialog === "project" && <ProjectDialog onClose={close} />}
    </>
  );
}

export function Shell({ unread, children }: { unread: number; children: ReactNode }) {
  const ws = useWorkspace();
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [mobile, setMobile] = useState(false);
  const base = `/w/${ws.workspace.id}`;

  useEffect(() => setCollapsed(localStorage.getItem("pp-sidebar") === "collapsed"), []);
  useEffect(() => setMobile(false), [pathname]);
  const toggle = () => { localStorage.setItem("pp-sidebar", collapsed ? "open" : "collapsed"); setCollapsed(!collapsed); };
  const signOut = async () => { await supabase().auth.signOut(); router.push("/login"); router.refresh(); };

  const sidebar = (compact: boolean) => (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-text">
      <div className="flex h-14 items-center gap-2 px-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-sm font-bold text-white">P</span>
        {!compact && <span className="font-semibold text-white">ProjectPulse</span>}
        {mobile && <button type="button" aria-label="Close menu" className="ml-auto p-1 md:hidden" onClick={() => setMobile(false)}><X size={18} /></button>}
      </div>
      <div className={clsx("pb-2", compact ? "px-2" : "px-3")}>
        <WorkspaceSwitcher compact={compact} />
      </div>
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 py-2" aria-label="Main">
        {NAV.filter((n) => !(n.team && isClient(ws)) && (n.show?.(ws) ?? true)).map((n) => {
          const href = `${base}/${n.path}`;
          const active = pathname === href || pathname.startsWith(`${href}/`) || (n.path === "board" && pathname.startsWith(`${base}/tasks/`));
          return (
            <Link key={n.path} href={href} title={n.label} aria-current={active ? "page" : undefined}
              className={clsx("flex items-center gap-3 rounded-lg px-3 py-2 text-sm", active ? "bg-sidebar-active font-medium text-white" : "hover:bg-sidebar-active/60 hover:text-white", compact && "justify-center px-0")}>
              <n.icon size={17} className="shrink-0" /><span className={compact ? "sr-only" : undefined}>{n.label}</span>
            </Link>
          );
        })}
      </nav>
      <button type="button" onClick={toggle} className="hidden items-center justify-center gap-2 border-t border-white/10 py-2.5 text-xs hover:text-white md:flex" aria-label={compact ? "Expand sidebar" : "Collapse sidebar"}>
        {compact ? <ChevronsRight size={16} /> : <><ChevronsLeft size={16} />Collapse</>}
      </button>
    </div>
  );

  return (
    <div className="flex min-h-dvh">
      <aside className={clsx("sticky top-0 hidden h-dvh shrink-0 md:block", collapsed ? "w-16" : "w-60")}>{sidebar(collapsed)}</aside>
      {mobile && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setMobile(false)} />
          <aside className="relative h-full w-64">{sidebar(false)}</aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-1 border-b border-line bg-surface px-2 sm:gap-2 sm:px-4">
          <button type="button" className="p-2 md:hidden" aria-label="Open menu" onClick={() => setMobile(true)}><Menu size={20} /></button>
          <GlobalSearch />
          <div className="ml-auto flex items-center gap-1">
            <QuickCreate />
            <Notifications initialUnread={unread} />
            <Popover label="Account menu" button={<Avatar name={ws.profile.full_name || ws.profile.email} size={28} />}>
              {(close) => (
                <div className="py-1">
                  <div className="border-b border-line px-4 py-2">
                    <p className="truncate text-sm font-semibold">{ws.profile.full_name}</p>
                    <p className="truncate text-xs text-muted">{ws.profile.email}</p>
                  </div>
                  <Link href={`${base}/settings?tab=profile`} onClick={close} className={menuItem}>Profile & preferences</Link>
                  <Link href="/workspaces" onClick={close} className={menuItem}>Workspaces</Link>
                  <button type="button" onClick={() => void signOut()} className={clsx(menuItem, "flex items-center gap-2")}><LogOut size={14} />Sign out</button>
                </div>
              )}
            </Popover>
          </div>
        </header>
        {ws.workspace.archived_at && <div className="bg-warning-soft px-4 py-2 text-sm text-warning">This workspace is archived. Everything is read-only.</div>}
        <main className="mx-auto w-full max-w-7xl min-w-0 flex-1 p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
