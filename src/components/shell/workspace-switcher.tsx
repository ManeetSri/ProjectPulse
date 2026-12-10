"use client";
import clsx from "clsx";
import { Check, ChevronsUpDown, LayoutGrid, Plus, Search, Settings } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { optionOf, ROLES } from "@/lib/constants";
import { can } from "@/lib/permissions";
import { menuItemClass, Popover } from "../menu";
import { useWorkspace } from "../workspace-context";
import { WorkspaceLogo } from "../workspace-logo";
import { useCreate } from "./create";

/** Current workspace, a searchable list of the others, and workspace actions. */
export function WorkspaceSwitcher({ compact, onNavigate }: { compact: boolean; onNavigate?: () => void }) {
  const ws = useWorkspace();
  const router = useRouter();
  const { create } = useCreate();
  const [term, setTerm] = useState("");
  const current = ws.workspace;
  // A search box over one or two names is only in the way.
  const searchable = ws.memberships.length > 5;
  const list = ws.memberships.filter((m) => m.workspace.name.toLowerCase().includes(term.trim().toLowerCase()));
  const go = (href: string, close: () => void) => { close(); onNavigate?.(); router.push(href); };
  return (
    // The name starts with the words on the button, so asking for it by voice works.
    <Popover label={`${current.name} ${optionOf(ROLES, ws.role).label}. Switch workspace`} align="start" width={272} onOpen={() => setTerm("")}
      triggerClass={clsx("flex w-full items-center gap-2 rounded-md border border-line bg-surface p-1.5 text-left hover:border-line-strong", compact && "justify-center")}
      trigger={<>
        <WorkspaceLogo workspace={current} size={24} />
        {!compact && <><span className="min-w-0 flex-1"><span className="block truncate text-sm leading-4 font-medium">{current.name}</span><span className="block truncate text-xs leading-4 text-faint">{optionOf(ROLES, ws.role).label}</span></span><ChevronsUpDown size={14} className="shrink-0 text-faint" aria-hidden /></>}
      </>}>
      {(close) => (
        <>
          {searchable ? (
            <div className="flex items-center gap-2 border-b border-line px-3 py-2">
              <Search size={14} className="shrink-0 text-faint" aria-hidden />
              <input data-autofocus aria-label="Search workspaces" className="w-full bg-transparent text-sm outline-none" placeholder="Find a workspace…" value={term}
                onChange={(e) => setTerm(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && list[0]) go(`/w/${list[0].workspace.id}/overview`, close); }} />
            </div>
          ) : <p className="px-3 pt-2.5 text-xs font-semibold text-muted">Your workspaces</p>}
          <ul role="menu" aria-label="Workspaces" className="max-h-64 overflow-y-auto py-1">
            {list.map((m) => {
              const active = m.workspace.id === current.id;
              return (
                <li key={m.workspace.id} role="none">
                  <button type="button" role="menuitemradio" aria-checked={active} data-autofocus={active && !searchable ? true : undefined} className={menuItemClass} onClick={() => (active ? close() : go(`/w/${m.workspace.id}/overview`, close))}>
                    <WorkspaceLogo workspace={m.workspace} size={22} />
                    <span className="min-w-0 flex-1"><span className="block truncate">{m.workspace.name}</span><span className="block text-xs text-faint">{optionOf(ROLES, m.role).label}{m.workspace.archived_at ? " · archived" : ""}</span></span>
                    {active && <Check size={14} className="shrink-0 text-accent-text" aria-label="Current workspace" />}
                  </button>
                </li>
              );
            })}
            {list.length === 0 && <li role="none" className="px-3 py-2 text-xs text-muted">No workspace matches.</li>}
          </ul>
          <div role="menu" aria-label="Workspace actions" className="border-t border-line py-1">
            {ws.mayCreateWorkspace && <button type="button" role="menuitem" className={menuItemClass} onClick={() => { close(); create("workspace"); }}><Plus size={15} />New workspace</button>}
            {(can(ws, "workspace.update") || can(ws, "workspace.archive")) && <button type="button" role="menuitem" className={menuItemClass} onClick={() => go(`/w/${current.id}/settings?tab=workspace`, close)}><Settings size={15} />Workspace settings</button>}
            <button type="button" role="menuitem" className={menuItemClass} onClick={() => go("/workspaces", close)}><LayoutGrid size={15} />Manage workspaces</button>
          </div>
        </>
      )}
    </Popover>
  );
}
