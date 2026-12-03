import clsx from "clsx";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";

export type SettingsLink = { key: string; label: string; href: string; external?: boolean };

/** The settings console's side navigation. Entries marked external open their own page. */
export function SettingsNav({ groups, active }: { groups: { label: string; items: SettingsLink[] }[]; active: string }) {
  return (
    <nav aria-label="Settings" className="flex gap-4 overflow-x-auto pb-1 lg:block lg:space-y-4 lg:overflow-visible">
      {groups.filter((g) => g.items.length).map((g) => (
        <div key={g.label} className="shrink-0">
          <p className="mb-1 px-2 text-[11px] font-medium text-faint uppercase">{g.label}</p>
          <ul className="flex gap-px lg:block">
            {g.items.map((i) => (
              <li key={i.key}>
                <Link href={i.href} aria-current={i.key === active ? "page" : undefined}
                  className={clsx("btn flex h-8 items-center gap-1.5 rounded-md px-2 text-[13px] whitespace-nowrap", i.key === active ? "bg-selected font-medium text-ink" : "text-muted hover:bg-hover hover:text-ink")}>
                  {i.label}{i.external && <ArrowUpRight size={12} className="text-faint" aria-hidden />}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
