import clsx from "clsx";
import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { Menu, type MenuItem } from "./menu";
import { buttonClass } from "./ui";

export type SettingsLink = { key: string; label: string; href: string };

/** The settings console's side navigation. On a narrow screen it is one button that lists every section. */
export function SettingsNav({ groups, active }: { groups: { label: string; items: SettingsLink[] }[]; active: string }) {
  const shown = groups.filter((g) => g.items.length);
  const current = shown.flatMap((g) => g.items).find((i) => i.key === active);
  const items: MenuItem[] = shown.flatMap((g): MenuItem[] => [{ type: "label", label: g.label }, ...g.items.map((i) => ({ label: i.label, href: i.href, selected: i.key === active }))]);
  return (
    <>
      <div className="lg:hidden">
        <Menu label={`Settings section: ${current?.label ?? "Settings"}. Change section`} align="start" width={360} items={items}
          triggerClass={clsx(buttonClass(), "w-full !justify-between")}
          trigger={<><span className="min-w-0 truncate">{current?.label ?? "Choose a section"}</span><ChevronDown size={16} className="shrink-0 text-faint" aria-hidden /></>} />
      </div>
      <nav aria-label="Settings sections" className="hidden space-y-4 lg:block">
        {shown.map((g) => (
          <div key={g.label}>
            <p className="mb-1 px-2 text-xs font-medium text-faint uppercase">{g.label}</p>
            <ul>
              {g.items.map((i) => (
                <li key={i.key}>
                  <Link href={i.href} aria-current={i.key === active ? "page" : undefined}
                    className={clsx("btn flex h-9 items-center gap-1.5 rounded-md px-3 text-sm whitespace-nowrap", i.key === active ? "bg-selected font-medium text-ink" : "text-muted hover:bg-hover hover:text-ink")}>
                    {i.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </>
  );
}
