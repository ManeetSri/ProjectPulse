"use client";
import clsx from "clsx";
import { ChevronsUpDown, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { projectGroupsFor } from "@/lib/project-tabs";
import { BrandLogo, BrandMark } from "../brand";
import { Avatar } from "../ui";
import { useWorkspace } from "../workspace-context";
import { entryFor, settingsNav, visibleNav, type NavItem } from "./nav";
import { UserMenu } from "./user-menu";
import { WorkspaceSwitcher } from "./workspace-switcher";

/** While a project is open, its groups sit under Projects. Only what the viewer may open is listed. */
function ProjectNav({ projectId }: { projectId: string }) {
  const ws = useWorkspace();
  const tab = useSearchParams().get("tab") ?? "overview";
  const project = ws.projects.find((p) => p.id === projectId);
  if (!project) return null;
  const here = `/w/${ws.workspace.id}/projects/${projectId}`;
  const groups = projectGroupsFor(ws, projectId);
  const current = groups.find((g) => g.views.some((v) => v.key === tab)) ?? groups[0];
  return (
    <div className="mt-1 mb-1.5 ml-4 border-l border-line pl-2">
      <p className="truncate px-2 py-1 text-xs font-semibold text-ink" title={project.name}>{project.name}</p>
      <ul aria-label={`${project.name} sections`} className="space-y-px">
        {groups.map((g) => (
          <li key={g.label}>
            <Link href={`${here}?tab=${g.views[0].key}`} aria-current={g === current ? "page" : undefined}
              className={clsx("btn flex min-h-8 items-center rounded-md px-2 text-sm transition-colors", g === current ? "bg-selected font-medium text-ink" : "text-muted hover:bg-hover hover:text-ink")}>
              <span className="truncate">{g.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Sidebar({ compact, onToggle }: { compact: boolean; onToggle: () => void }) {
  const ws = useWorkspace();
  const pathname = usePathname();
  const base = `/w/${ws.workspace.id}`;
  const [, , , section = "overview", record] = pathname.split("/");
  const current = entryFor(ws, section)?.label;
  const openProject = !compact && section === "projects" && ws.projects.some((p) => p.id === record) ? record : null;
  const toggleLabel = compact ? "Expand sidebar" : "Collapse sidebar";

  const link = (item: NavItem) => {
    const active = item.label === current;
    const parent = active && item.label === "Projects" && !!openProject;
    return (
      <li key={item.label}>
        <Link href={`${base}/${item.tabs[0].path}`} aria-current={active ? (parent ? "true" : "page") : undefined}
          className={clsx("btn relative flex rounded-md transition-colors", compact ? "flex-col items-center gap-0.5 px-0.5 py-1.5 text-xs" : "h-9 items-center gap-2.5 px-2.5 text-sm",
            active ? "font-medium text-ink" : "text-muted hover:bg-hover hover:text-ink", active && !parent && "bg-selected",
            active && !compact && "before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-accent")}>
          <item.icon size={compact ? 18 : 16} className={clsx("shrink-0", active && "text-accent-text")} aria-hidden /><span className="max-w-full truncate">{item.label}</span>
        </Link>
        {item.label === "Projects" && openProject && <Suspense fallback={null}><ProjectNav projectId={openProject} /></Suspense>}
      </li>
    );
  };

  const toggle = (
    <button type="button" onClick={onToggle} aria-label={toggleLabel} title={toggleLabel} className="btn-icon grid size-8 shrink-0 place-items-center rounded-md text-faint hover:bg-hover hover:text-ink">
      {compact ? <PanelLeftOpen size={16} aria-hidden /> : <PanelLeftClose size={16} aria-hidden />}
    </button>
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar">
      <div className={clsx("flex h-13 shrink-0 items-center border-b border-line", compact ? "justify-center px-1.5" : "px-3.5")}>
        <Link href={`${base}/overview`} className="flex min-w-0 items-center gap-2" aria-label="ProjectPulse home">
          {compact ? <BrandMark size={26} /> : <BrandLogo height={24} />}
        </Link>
      </div>
      <div className={clsx("shrink-0 py-2.5", compact ? "px-1.5" : "px-2.5")}><WorkspaceSwitcher compact={compact} /></div>
      <nav className={clsx("flex min-h-0 flex-1 flex-col overflow-y-auto pb-2", compact ? "px-1.5" : "px-2.5")} aria-label="Main">
        <ul className="space-y-0.5">{visibleNav(ws).map(link)}</ul>
        <ul className="mt-auto pt-2">{link(settingsNav(ws))}</ul>
      </nav>
      <div className={clsx("flex shrink-0 gap-1 border-t border-line p-1.5", compact ? "flex-col items-center" : "items-center")}>
        {compact && toggle}
        <UserMenu align="start" triggerClass={clsx("flex min-w-0 items-center gap-2 rounded-md p-1.5 text-left hover:bg-hover", compact ? "justify-center" : "flex-1")}
          trigger={<>
            <Avatar name={ws.profile.full_name || ws.profile.email} size={28} />
            {!compact && <><span className="min-w-0 flex-1"><span className="block truncate text-sm leading-4 font-medium">{ws.profile.full_name || "Your account"}</span><span className="block truncate text-xs leading-4 text-faint">{ws.profile.email}</span></span><ChevronsUpDown size={14} className="shrink-0 text-faint" aria-hidden /></>}
          </>} />
        {!compact && toggle}
      </div>
    </div>
  );
}
