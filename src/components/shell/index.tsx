"use client";
import { useIsClient, useStored } from "@/lib/client-store";
import clsx from "clsx";
import { ChevronDown, ChevronsLeft, ChevronsRight, ChevronsUpDown, Menu as MenuIcon, Search, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { flushDeliveries } from "@/lib/delivery-flush";
import { Modal } from "../feedback";
import { PushBridge } from "../push-bridge";
import { Tip } from "../menu";
import { Avatar, IconButton, iconButtonClass } from "../ui";
import { useWorkspace } from "../workspace-context";
import { CommandMenu } from "./command-menu";
import { CreateMenu, CreateProvider } from "./create";
import { Breadcrumbs, CrumbProvider } from "./crumbs";
import { visibleNav } from "./nav";
import { NotificationBell } from "./notifications";
import { ThemeMenu } from "./theme";
import { UserMenu } from "./user-menu";
import { WorkspaceSwitcher } from "./workspace-switcher";

/** A damaged preference is ignored. */
const parseList = (saved: string | null): string[] => { try { const value = JSON.parse(saved ?? "[]"); return Array.isArray(value) ? value : []; } catch { return []; } };

function Sidebar({ compact, onToggle, onClose }: { compact: boolean; onToggle?: () => void; onClose?: () => void }) {
  const ws = useWorkspace();
  const pathname = usePathname();
  const base = `/w/${ws.workspace.id}`;
  const [savedGroups, saveGroups] = useStored("pp-nav-closed");
  const closed = parseList(savedGroups);
  const toggleGroup = (label: string) => {
    const next = closed.includes(label) ? closed.filter((l) => l !== label) : [...closed, label];
    saveGroups(JSON.stringify(next));
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar">
      <div className={clsx("flex h-12 shrink-0 items-center gap-2 border-b border-line", compact ? "justify-center px-2" : "px-3")}>
        <Link href={`${base}/overview`} onClick={onClose} className="flex min-w-0 items-center gap-2" aria-label="ProjectPulse dashboard">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-accent text-[13px] font-bold text-accent-fg">P</span>
          {!compact && <span className="truncate text-sm font-semibold tracking-tight">ProjectPulse</span>}
        </Link>
        {onClose && <IconButton label="Close menu" className="ml-auto" onClick={onClose}><X size={16} /></IconButton>}
      </div>
      <div className={clsx("shrink-0 py-2.5", compact ? "px-2" : "px-3")}><WorkspaceSwitcher compact={compact} onNavigate={onClose} /></div>
      <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-3" aria-label="Main">
        {visibleNav(ws).map((group, index) => {
          const hasActive = group.items.some((i) => pathname === `${base}/${i.path}` || pathname.startsWith(`${base}/${i.path}/`));
          const open = compact || hasActive || !closed.includes(group.label);
          return (
            <div key={group.label} className={clsx(index > 0 && (compact ? "mt-2 border-t border-line pt-2" : "mt-3"))}>
              {!compact && (
                <button type="button" aria-expanded={open} disabled={hasActive} onClick={() => toggleGroup(group.label)} className="mb-0.5 flex w-full items-center justify-between rounded px-2 py-0.5 text-[11px] font-medium text-faint uppercase hover:text-ink disabled:cursor-default disabled:hover:text-faint">
                  {group.label}{!hasActive && <ChevronDown size={12} className={clsx("transition-transform", !open && "-rotate-90")} aria-hidden />}
                </button>
              )}
              {open && (
                <ul className="space-y-px">
                  {group.items.map((n) => {
                    const href = `${base}/${n.path}`;
                    const active = pathname === href || pathname.startsWith(`${href}/`);
                    return (
                      <li key={n.path}>
                        <Tip label={n.label} disabled={!compact}>
                          <Link href={href} onClick={onClose} aria-current={active ? "page" : undefined}
                            className={clsx("btn flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] transition-colors", active ? "bg-selected font-medium text-ink" : "text-muted hover:bg-hover hover:text-ink", compact && "justify-center")}>
                            <n.icon size={16} className={clsx("shrink-0", active && "text-accent-text")} aria-hidden /><span className={compact ? "sr-only" : "truncate"}>{n.label}</span>
                          </Link>
                        </Tip>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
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

export function Shell({ unread, children }: { unread: number; children: ReactNode }) {
  const ws = useWorkspace();
  const pathname = usePathname();
  const [savedSidebar, saveSidebar] = useStored("pp-sidebar");
  const isClientSide = useIsClient();
  // Tablets start with the icon rail until someone chooses otherwise.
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
        <div className="flex min-h-dvh">
          <aside className={clsx("sticky top-0 hidden h-dvh shrink-0 border-r border-line transition-[width] duration-150 md:block", collapsed ? "w-14" : "w-60")}><Sidebar compact={collapsed} onToggle={toggle} /></aside>
          {mobile && <Modal title="Menu" variant="nav" onClose={() => setMobile(false)}><div className="h-dvh"><Sidebar compact={false} onClose={() => setMobile(false)} /></div></Modal>}
          <div className="flex min-w-0 flex-1 flex-col">
            <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-1.5 border-b border-line bg-bg px-2.5 sm:gap-2 sm:px-4">
              <IconButton label="Open menu" className="!size-8 md:hidden" onClick={() => setMobile(true)}><MenuIcon size={18} /></IconButton>
              <div className="min-w-0 flex-1"><Breadcrumbs /></div>
              <button type="button" onClick={() => setSearching(true)} aria-label="Search" className="btn flex h-8 shrink-0 items-center gap-2 rounded-md px-2 text-[13px] text-muted hover:bg-hover lg:w-56 lg:border lg:border-line-strong lg:bg-input">
                <Search size={15} aria-hidden /><span className="hidden text-faint lg:inline">Search…</span><kbd className="ml-auto hidden rounded border border-line px-1 text-[10px] text-faint lg:inline">{mac ? "⌘K" : "Ctrl K"}</kbd>
              </button>
              <CreateMenu />
              <NotificationBell initialUnread={unread} />
              <span className="hidden sm:inline-flex"><ThemeMenu /></span>
              <UserMenu triggerClass={clsx(iconButtonClass, "!size-8")} trigger={<Avatar name={ws.profile.full_name || ws.profile.email} size={26} />} />
            </header>
            {!ws.upToDate && <div className="border-b border-warning-line bg-warning-soft px-4 py-2 text-[13px] text-warning" role="alert">The database is behind this version of the app. Run <code>supabase/upgrade.sql</code> in the Supabase SQL editor to enable the new features.</div>}
            {ws.workspace.archived_at && <div className="border-b border-warning-line bg-warning-soft px-4 py-2 text-[13px] text-warning" role="status">This workspace is archived. Everything is read-only.</div>}
            <main id="content" tabIndex={-1} className="outline-none mx-auto w-full max-w-[100rem] min-w-0 flex-1 p-3 sm:p-5 lg:px-7">{children}</main>
          </div>
        </div>
        {searching && <CommandMenu onClose={closeSearch} />}
        <PushBridge />
      </CrumbProvider>
    </CreateProvider>
  );
}
