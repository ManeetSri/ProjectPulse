"use client";
import { useIsClient, useStored } from "@/lib/client-store";
import clsx from "clsx";
import { Search, Sparkles, X } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { flushDeliveries } from "@/lib/delivery-flush";
import { can, canVisit, isClient } from "@/lib/permissions";
import { Opening } from "../opening";
import { PushBridge } from "../push-bridge";
import { Avatar, IconButton, iconButtonClass, Tabs } from "../ui";
import { useWorkspace } from "../workspace-context";
import { CreateMenu, CreateProvider } from "./create";
import { Breadcrumbs, CrumbProvider } from "./crumbs";
import { entryFor, offersAI } from "./nav";
import { NotificationBell } from "./notifications";
import { BottomBar, MoreSheet } from "./phone-nav";
import { Sidebar } from "./sidebar";
import { ThemeMenu } from "./theme";
import { UserMenu } from "./user-menu";

const CommandMenu = dynamic(() => import("./command-menu").then((m) => m.CommandMenu), { loading: Opening });

/** Workspaces set up before the menu changed are told once where things went. */
const MENU_CHANGED = "2026-12-15";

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
  const [more, setMore] = useState(false);
  if (!useIsClient() || seen || !ws.workspace.created_at || ws.workspace.created_at >= MENU_CHANGED) return null;
  return (
    // A phone shows one line, with the detail a tap away.
    <div className="flex flex-wrap items-center gap-x-3 border-b border-line bg-accent-soft/50 py-1 pr-1.5 pl-4 text-sm" role="status">
      <p className="min-w-0 flex-1 py-1">
        <strong>The menu is simpler now.</strong>{" "}
        <span className={clsx(!more && "max-sm:hidden")}>{isClient(ws) ? "Bugs are now called Problems, and the calendar is inside Meetings." : `Tasks, bugs and sprints are under Work. The calendar is in Meetings${canVisit(ws, "team") ? " and members are in People" : ""}. Dashboard and My work are now Home.`}</span>
      </p>
      {!more && <button type="button" className="min-h-9 font-medium text-accent-text hover:underline pointer-coarse:min-h-11 sm:hidden" onClick={() => setMore(true)}>What moved?</button>}
      <IconButton label="Got it, hide this message" onClick={() => setSeen("seen")}><X size={15} aria-hidden /></IconButton>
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
  const [more, setMore] = useState(false);
  const [searching, setSearching] = useState(false);
  const closeSearch = useCallback(() => setSearching(false), []);
  const mac = isClientSide ? /Mac|iPhone|iPad/.test(navigator.platform) : true;

  // Navigating closes the phone's "More" sheet.
  const [shownPath, setShownPath] = useState(pathname);
  if (shownPath !== pathname) { setShownPath(pathname); setMore(false); }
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
        {/* Pages read data-nav to avoid repeating what the full sidebar already shows. */}
        <div className="pp-enter group/shell flex min-h-dvh" data-nav={collapsed ? "rail" : "full"}>
          <aside aria-label="Sidebar" className={clsx("sticky top-0 hidden h-dvh shrink-0 border-r border-line transition-[width] duration-150 md:block", collapsed ? "w-[4.75rem]" : "w-60")}><Sidebar compact={collapsed} onToggle={toggle} /></aside>
          <div className="flex min-w-0 flex-1 flex-col">
            <header className="sticky top-0 z-20 flex h-13 shrink-0 items-center gap-1.5 border-b border-line bg-bg px-2.5 sm:gap-2 sm:px-4">
              <div className="min-w-0 flex-1"><Breadcrumbs /></div>
              <button type="button" onClick={() => setSearching(true)} aria-label="Search" aria-keyshortcuts="Meta+K Control+K" className="btn flex h-9 shrink-0 items-center gap-2 rounded-md px-2.5 pointer-coarse:min-w-11 pointer-coarse:justify-center text-sm text-muted hover:bg-hover lg:w-64 lg:border lg:border-line-strong lg:bg-input">
                <Search size={15} aria-hidden /><span className="hidden text-faint lg:inline">Search…</span><kbd aria-hidden className="ml-auto hidden rounded border border-line px-1 text-xs text-faint lg:inline">{mac ? "⌘K" : "Ctrl K"}</kbd>
              </button>
              {offersAI(ws) && <Link href={`/w/${ws.workspace.id}/assistant`} aria-label="AI assistant" title="AI assistant" className={clsx(iconButtonClass, "!size-8")}><Sparkles size={16} aria-hidden /></Link>}
              <CreateMenu />
              <NotificationBell initialUnread={unread} />
              <span className="hidden sm:inline-flex"><ThemeMenu /></span>
              {/* On wider screens the account sits at the foot of the sidebar. */}
              <span className="inline-flex md:hidden"><UserMenu triggerClass={clsx(iconButtonClass, "!size-8")} trigger={<Avatar name={ws.profile.full_name || ws.profile.email} size={28} />} /></span>
            </header>
            <WhatMoved />
            {!ws.upToDate && can(ws, "workspace.update") && <div className="border-b border-warning-line bg-warning-soft px-4 py-2 text-sm text-warning" role="alert">The database is behind this version of the app. Run <code>supabase/upgrade.sql</code> in the Supabase SQL editor to enable the new features.</div>}
            {ws.workspace.archived_at && <div className="border-b border-warning-line bg-warning-soft px-4 py-2 text-sm text-warning" role="status">This workspace is archived. Everything is read-only.</div>}
            {/* Room at the bottom so the phone bar never covers the last row. */}
            <main id="content" tabIndex={-1} className="outline-none mx-auto w-full max-w-[100rem] min-w-0 flex-1 p-3 pb-[calc(4.5rem+env(safe-area-inset-bottom))] sm:p-5 sm:pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-5 lg:px-7"><SectionTabs />{children}</main>
          </div>
        </div>
        <BottomBar onMore={() => setMore(true)} />
        {more && <MoreSheet onClose={() => setMore(false)} />}
        {searching && <CommandMenu onClose={closeSearch} />}
        <PushBridge />
      </CrumbProvider>
    </CreateProvider>
  );
}
