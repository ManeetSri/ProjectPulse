"use client";
/** The phone's way around: a bar along the bottom, and a sheet for what does not fit on it. */
import clsx from "clsx";
import { ChevronRight, ChevronsUpDown, MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Modal } from "../feedback";
import { Avatar } from "../ui";
import { useWorkspace } from "../workspace-context";
import { BAR_SIZE, entryFor, settingsNav, visibleNav } from "./nav";
import { UserMenu } from "./user-menu";
import { WorkspaceSwitcher } from "./workspace-switcher";

export function BottomBar({ onMore }: { onMore: () => void }) {
  const ws = useWorkspace();
  const pathname = usePathname();
  const base = `/w/${ws.workspace.id}`;
  const shown = visibleNav(ws).slice(0, BAR_SIZE);
  const current = entryFor(ws, pathname.split("/")[3] ?? "overview")?.label;
  const elsewhere = !shown.some((i) => i.label === current);
  const item = (active: boolean) => clsx("btn relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-xs",
    active ? "font-semibold text-accent-text before:absolute before:inset-x-3 before:top-0 before:h-0.5 before:rounded-full before:bg-accent" : "text-muted");
  return (
    <nav aria-label="Quick menu" className="fixed inset-x-0 bottom-0 z-20 flex h-[calc(3.5rem+env(safe-area-inset-bottom))] border-t border-line bg-sidebar pb-[env(safe-area-inset-bottom)] md:hidden">
      {shown.map((i) => (
        <Link key={i.label} href={`${base}/${i.tabs[0].path}`} aria-current={i.label === current ? "page" : undefined} className={item(i.label === current)}>
          <i.icon size={20} aria-hidden /><span className="max-w-full truncate">{i.label}</span>
        </Link>
      ))}
      <button type="button" onClick={onMore} aria-haspopup="dialog" className={item(elsewhere)}><MoreHorizontal size={20} aria-hidden /><span>More</span></button>
    </nav>
  );
}

/** Only what the bar does not already show, with the workspace and account that the sidebar holds on a desktop. */
export function MoreSheet({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const pathname = usePathname();
  const base = `/w/${ws.workspace.id}`;
  const current = entryFor(ws, pathname.split("/")[3] ?? "overview")?.label;
  const rest = [...visibleNav(ws).slice(BAR_SIZE), settingsNav(ws)];
  return (
    <Modal title="More" variant="sheet" onClose={onClose}>
      <div className="space-y-3 pb-[env(safe-area-inset-bottom)]">
        <WorkspaceSwitcher compact={false} onNavigate={onClose} />
        <nav aria-label="More menu">
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
            {rest.map((i) => (
              <li key={i.label}>
                <Link href={`${base}/${i.tabs[0].path}`} onClick={onClose} aria-current={i.label === current ? "page" : undefined}
                  className={clsx("flex min-h-12 items-center gap-3 px-3.5 text-sm", i.label === current ? "bg-selected font-medium text-ink" : "text-ink hover:bg-hover")}>
                  <i.icon size={18} className={clsx("shrink-0", i.label === current ? "text-accent-text" : "text-muted")} aria-hidden />
                  <span className="min-w-0 flex-1">{i.label}{i.tabs.length > 1 && <span className="block text-xs font-normal text-muted">{i.tabs.map((t) => t.label).join(", ")}</span>}</span>
                  <ChevronRight size={16} className="shrink-0 text-faint" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <UserMenu align="start" onNavigate={onClose} triggerClass="flex min-h-14 w-full items-center gap-3 rounded-lg border border-line px-3.5 text-left hover:bg-hover"
          trigger={<>
            <Avatar name={ws.profile.full_name || ws.profile.email} size={32} />
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{ws.profile.full_name || "Your account"}</span><span className="block truncate text-xs text-faint">{ws.profile.email}</span></span>
            <ChevronsUpDown size={16} className="shrink-0 text-faint" aria-hidden />
          </>} />
      </div>
    </Modal>
  );
}
