"use client";
/**
 * A project's groups and the pages inside the open one. On a phone they are one button, because two
 * rows of tabs push the work off the screen. With the full sidebar showing, the groups are there
 * already, so only the pages are repeated here.
 */
import clsx from "clsx";
import { ChevronDown } from "lucide-react";
import Link from "next/link";
import type { ProjectGroup } from "@/lib/project-tabs";
import { Menu, type MenuItem } from "./menu";
import { buttonClass, Tabs } from "./ui";

export function ProjectSections({ groups, here, tab }: { groups: ProjectGroup[]; here: string; tab: string }) {
  const group = groups.find((g) => g.views.some((v) => v.key === tab)) ?? groups[0];
  const view = group.views.find((v) => v.key === tab) ?? group.views[0];
  const several = group.views.length > 1;
  const items: MenuItem[] = groups.flatMap((g): MenuItem[] => (g.views.length > 1
    ? [{ type: "label", label: g.label }, ...g.views.map((v) => ({ label: v.label, href: `${here}?tab=${v.key}`, selected: v.key === tab }))]
    : [{ type: "separator" }, { label: g.label, href: `${here}?tab=${g.views[0].key}`, selected: g.views[0].key === tab }]));

  return (
    <>
      <div className="mb-3 md:hidden">
        <Menu label={`Project section: ${group.label}${several ? `, ${view.label}` : ""}. Change section`} align="start" width={360} items={items}
          triggerClass={clsx(buttonClass(), "w-full !justify-between")}
          trigger={<><span className="min-w-0 truncate">{several ? <><span className="text-muted">{group.label} · </span>{view.label}</> : group.label}</span><ChevronDown size={16} className="shrink-0 text-faint" aria-hidden /></>} />
      </div>
      <div className="hidden md:block md:group-data-[nav=full]/shell:hidden">
        <Tabs label="Project sections" active={group.label} items={groups.map((g) => ({ key: g.label, label: g.label, href: `${here}?tab=${g.views[0].key}` }))} />
      </div>
      {several && (
        <nav aria-label={`${group.label} views`} className="mb-3 hidden flex-wrap gap-1.5 md:flex md:group-data-[nav=full]/shell:mb-4 md:group-data-[nav=full]/shell:border-b md:group-data-[nav=full]/shell:border-line md:group-data-[nav=full]/shell:pb-3">
          {group.views.map((v) => (
            <Link key={v.key} href={`${here}?tab=${v.key}`} scroll={false} aria-current={v.key === tab ? "page" : undefined}
              className={clsx("inline-flex items-center rounded-md border px-3 py-1.5 text-xs transition-colors pointer-coarse:min-h-11", v.key === tab ? "border-accent bg-accent-soft font-medium text-accent-text" : "border-line text-muted hover:bg-hover hover:text-ink")}>{v.label}</Link>
          ))}
        </nav>
      )}
    </>
  );
}
