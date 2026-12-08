"use client";
import { BrandLogo, BrandMark } from "../brand";
import { useIsClient, useStored } from "@/lib/client-store";
import clsx from "clsx";
import { ChevronsLeft, ChevronsRight, ChevronsUpDown, MoreHorizontal, Search, Sparkles, X } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { flushDeliveries } from "@/lib/delivery-flush";
import { can, canVisit, isClient } from "@/lib/permissions";
import { Modal } from "../feedback";
import { Opening } from "../opening";
import { PushBridge } from "../push-bridge";
import { Avatar, IconButton, iconButtonClass, Tabs } from "../ui";
import { useWorkspace } from "../workspace-context";
import { CreateMenu, CreateProvider } from "./create";
import { Breadcrumbs, CrumbProvider } from "./crumbs";
import { BAR_SIZE, entryFor, offersAI, settingsNav, visibleNav, type NavItem } from "./nav";
import { NotificationBell } from "./notifications";
import { ThemeMenu } from "./theme";
import { UserMenu } from "./user-menu";
import { WorkspaceSwitcher } from "./workspace-switcher";

const CommandMenu = dynamic(() => import("./command-menu").then((m) => m.CommandMenu), { loading: Opening });

/** Workspaces set up before the menu changed are told once where things went. */
const MENU_CHANGED = "2026-12-15";

function Sidebar({ compact, onToggle, onClose }: { compact: boolean; onToggle?: () => void; onClose?: () => void }) {
  const ws = useWorkspace();
  const pathname = usePathname();
  const base = `/w/${ws.workspace.id}`;
  const current = entryFor(ws, pathname.split("/")[3] ?? "overview")?.label;
  const settings = settingsNav(ws);

  const link = (item: NavItem) => {
    const active = item.label === current;
    return (
      <li key={item.label}>
        <Link href={`${base}/${item.tabs[0].path}`} onClick={onClose} aria-current={active ? "page" : undefined}
          className={clsx("btn flex rounded-md transition-colors", compact ? "flex-col items-center gap-0.5 px-1 py-1.5 text-[10px]" : "h-9 items-center gap-2.5 px-2 text-[13px]",
            active ? "bg-selected font-medium text-ink" : "text-muted hover:bg-hover hover:text-ink")}>
          <item.icon size={compact ? 18 : 16} className={clsx("shrink-0", active && "text-accent-text")} aria-hidden /><span className="max-w-full truncate">{item.label}</span>
        </Link>
      </li>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar">
      <div className={clsx("flex h-12 shrink-0 items-center gap-2 border-b border-line", compact ? "justify-center px-2" : "px-3")}>
        <Link href={`${base}/overview`} onClick={onClose} className="flex min-w-0 items-center gap-2" aria-label="ProjectPulse home">
          {compact ? <BrandMark size={26} /> : <BrandLogo height={24} />}
        </Link>
        {onClose && <IconButton label="Close menu" className="ml-auto" onClick={onClose}><X size={16} /></IconButton>}
      </div>
      <div className={clsx("shrink-0 py-2.5", compact ? "px-2" : "px-3")}><WorkspaceSwitcher compact={compact} onNavigate={onClose} /></div>
      <nav className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-2" aria-label="Main">
        <ul className="space-y-0.5">{visibleNav(ws).map(link)}</ul>
        <ul className="mt-auto border-t border-line pt-2">{link(settings)}</ul>
      </nav>
      <div className="shrink-0 border-t border-line p-2">
        <UserMenu align="start" onNavigate={onClose} triggerClass={clsx("flex w-full items-center gap-2 rounded-md p-1.5 text-left hover:bg-hover", compact && "justify-center")}
          trigger={<>
            <Avatar name={ws.profile.full_name || ws.profile.email} size={26} />
            {!compact && <><span className="min-w-0 flex-1"><span className="block truncate text-[13px] leading-4 font-medium">{ws.profile.full_name || "Your account"}</span><span className="block truncate text-[11px] leading-4 text-faint">{ws.profile.email}</span></span><ChevronsUpDown size={14} className="shrink-0 text-faint" aria-hidden /></>}
          </>} />
        {onToggle && (
          <button type="button" onClick={onToggle} aria-label={compact ? "Expand sidebar" : "Collapse sidebar"} title={compact ? "Expand sidebar" : "Collapse sidebar"}
            className="mt-1 flex h-7 w-full items-center justify-center gap-1.5 rounded-md text-xs text-faint hover:bg-hover hover:text-ink">
            {compact ? <ChevronsRight size={15} /> : <><ChevronsLeft size={15} />Collapse</>}
          </button>
        )}
      </div>
    </div>
  );
}

/** The phone's main way around: the first few entries, and the rest behind "More". */
function BottomBar({ onMore }: { onMore: () => void }) {
  const ws = useWorkspace();
  const pathname = usePathname();
  const base = `/w/${ws.workspace.id}`;
  const shown = visibleNav(ws).slice(0, BAR_SIZE);
  const current = entryFor(ws, pathname.split("/")[3] ?? "overview")?.label;
  const elsewhere = !shown.some((i) => i.label === current);
  const item = (active: boolean) => clsx("btn flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[11px]", active ? "font-medium text-accent-text" : "text-muted");
  return (
    <nav aria-label="Quick menu" className="fixed inset-x-0 bottom-0 z-20 flex h-[calc(3.5rem+env(safe-area-inset-bottom))] border-t border-line bg-sidebar pb-[env(safe-area-inset-bottom)] md:hidden">
      {shown.map((i) => (
        <Link key={i.label} href={`${base}/${i.tabs[0].path}`} aria-current={i.label === current ? "page" : undefined} className={item(i.label === current)}>
          <i.icon size={19} aria-hidden /><span className="max-w-full truncate">{i.label}</span>
        </Link>
      ))}
      <button type="button" onClick={onMore} className={item(elsewhere)}><MoreHorizontal size={19} aria-hidden /><span>More</span></button>
    </nav>
  );
}

/** The pages that share a menu entry, offered side by side above the one that is open. */
function SectionTabs() {
  const ws = useWorkspace();
  const section = usePathname().split("/")[3] ?? "overview";
  const entry = entryFor(ws, section);
  if (!entry || entry.tabs.length < 2) return null;
  // The board and unplanned work are views of Tasks.
  const active = ["board", "backlog"].includes(section) ? "tasks" : section;
  return <Tabs label={entry.label} active={active} items={entry.tabs.map((t) => ({ key: t.path, label: t.label, href: `/w/${ws.workspace.id}/${t.path}` }))} />;
}

function WhatMoved() {
  const ws = useWorkspace();
  const [seen, setSeen] = useStored("pp-menu-moved");
  if (!useIsClient() || seen || !ws.workspace.created_at || ws.workspace.created_at >= MENU_CHANGED) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-accent-soft/50 px-4 py-2 text-[13px]" role="status">
      <p className="min-w-0 flex-1 basis-64">
        <strong>The menu is simpler now.</strong>{" "}
        {isClient(ws) ? "Bugs are now called Problems, and the calendar is inside Meetings." : `Tasks, bugs and sprints are under Work. The calendar is in Meetings${canVisit(ws, "team") ? " and members are in People" : ""}. Dashboard and My work are now Home.`}
      </p>
      <button type="button" className="font-medium text-accent-text hover:underline" onClick={() => setSeen("seen")}>Got it</button>
    </div>
  );
}

export function Shell({ unread, children }: { unread: number; children: ReactNode }) {
  const ws = useWorkspace();
  const pathname = usePathname();
  const [savedSidebar, saveSidebar] = useStored("pp-sidebar");
  const isClientSide = useIsClient();
  // Tablets start with the narrow menu, which keeps a name under every icon.
  const collapsed = savedSidebar ? savedSidebar === "collapsed" : isClientSide && window.innerWidth < 1100;
  const [mobile, setMobile] = useState(false);
  const [searching, setSearching] = useState(false);
  const closeSearch = useCallback(() => setSearching(false), []);
  const mac = isClientSide ? /Mac|iPhone|iPad/.test(navigator.platform) : true;

  // Navigating closes the phone menu.
  const [shownPath, setShownPath] = useState(pathname);
  if (shownPath !== pathname) { setShownPath(pathname); setMobile(false); }
  // Opening a workspace may create reminders; deliver them without waiting for the next change.
  useEffect(() => flushDeliveries(), [ws.workspace.id]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") { e.preventDefault(); setSearching((v) => !v); } };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  const toggle = () => saveSidebar(collapsed ? "open" : "collapsed");

  return (
    <CreateProvider>
      <CrumbProvider>
        {/* Moves focus itself: a "#content" history entry would confuse the router when a drawer closes. */}
        <a href="#content" onClick={(e) => { e.preventDefault(); document.getElementById("content")?.focus(); }} className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-accent focus:px-3 focus:py-1.5 focus:text-accent-fg">Skip to content</a>
        <div className="pp-enter flex min-h-dvh">
          <aside className={clsx("sticky top-0 hidden h-dvh shrink-0 border-r border-line transition-[width] duration-150 md:block", collapsed ? "w-[4.75rem]" : "w-60")}><Sidebar compact={collapsed} onToggle={toggle} /></aside>
          {mobile && <Modal title="Menu" variant="nav" onClose={() => setMobile(false)}><div className="h-dvh"><Sidebar compact={false} onClose={() => setMobile(false)} /></div></Modal>}
          <div className="flex min-w-0 flex-1 flex-col">
            <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-1.5 border-b border-line bg-bg px-2.5 sm:gap-2 sm:px-4">
              <div className="min-w-0 flex-1"><Breadcrumbs /></div>
              <button type="button" onClick={() => setSearching(true)} aria-label="Search" className="btn flex h-8 shrink-0 items-center gap-2 rounded-md px-2 text-[13px] text-muted hover:bg-hover lg:w-56 lg:border lg:border-line-strong lg:bg-input">
                <Search size={15} aria-hidden /><span className="hidden text-faint lg:inline">Search…</span><kbd className="ml-auto hidden rounded border border-line px-1 text-[10px] text-faint lg:inline">{mac ? "⌘K" : "Ctrl K"}</kbd>
              </button>
              {offersAI(ws) && <Link href={`/w/${ws.workspace.id}/assistant`} aria-label="AI assistant" title="AI assistant" className={clsx(iconButtonClass, "!size-8")}><Sparkles size={16} aria-hidden /></Link>}
              <CreateMenu />
              <NotificationBell initialUnread={unread} />
              <span className="hidden sm:inline-flex"><ThemeMenu /></span>
              <UserMenu triggerClass={clsx(iconButtonClass, "!size-8")} trigger={<Avatar name={ws.profile.full_name || ws.profile.email} size={26} />} />
            </header>
            <WhatMoved />
            {!ws.upToDate && can(ws, "workspace.update") && <div className="border-b border-warning-line bg-warning-soft px-4 py-2 text-[13px] text-warning" role="alert">The database is behind this version of the app. Run <code>supabase/upgrade.sql</code> in the Supabase SQL editor to enable the new features.</div>}
            {ws.workspace.archived_at && <div className="border-b border-warning-line bg-warning-soft px-4 py-2 text-[13px] text-warning" role="status">This workspace is archived. Everything is read-only.</div>}
            {/* Room at the bottom so the phone bar never covers the last row. */}
            <main id="content" tabIndex={-1} className="outline-none mx-auto w-full max-w-[100rem] min-w-0 flex-1 p-3 pb-[calc(4.5rem+env(safe-area-inset-bottom))] sm:p-5 sm:pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-5 lg:px-7"><SectionTabs />{children}</main>
          </div>
        </div>
        <BottomBar onMore={() => setMobile(true)} />
        {searching && <CommandMenu onClose={closeSearch} />}
        <PushBridge />
      </CrumbProvider>
    </CreateProvider>
  );
}
