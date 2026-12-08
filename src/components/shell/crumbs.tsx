"use client";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, Fragment, useContext, useEffect, useState, type ReactNode } from "react";
import { useWorkspace } from "../workspace-context";
import { sectionLabel } from "./nav";

export type Crumb = { label: string; href?: string };
const Ctx = createContext<{ trail: Crumb[] | null; set: (trail: Crumb[] | null) => void }>({ trail: null, set: () => {} });

export function CrumbProvider({ children }: { children: ReactNode }) {
  const [trail, set] = useState<Crumb[] | null>(null);
  return <Ctx.Provider value={{ trail, set }}>{children}</Ctx.Provider>;
}

/** Detail pages name the record they show; `href` values are relative to the workspace. */
export function Crumbs({ items }: { items: Crumb[] }) {
  const { set } = useContext(Ctx);
  const key = JSON.stringify(items);
  useEffect(() => {
    set(JSON.parse(key));
    return () => set(null);
  }, [key, set]);
  return null;
}

export function Breadcrumbs() {
  const ws = useWorkspace();
  const pathname = usePathname();
  const { trail } = useContext(Ctx);
  const base = `/w/${ws.workspace.id}`;
  const section = pathname.split("/")[3] ?? "overview";
  const items: Crumb[] = trail ?? [{ label: sectionLabel(ws, section) }];
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1 text-[13px]">
        <li className="hidden min-w-0 shrink lg:block"><Link href={`${base}/overview`} className="block max-w-40 truncate text-muted hover:text-ink">{ws.workspace.name}</Link></li>
        {items.map((c, i) => {
          const last = i === items.length - 1;
          return (
            <Fragment key={i}>
              <li aria-hidden className={i === 0 ? "hidden text-faint lg:block" : "hidden text-faint sm:block"}><ChevronRight size={13} /></li>
              <li className={last ? "min-w-0 truncate font-medium" : "hidden min-w-0 sm:block"} aria-current={last ? "page" : undefined}>
                {c.href && !last ? <Link href={`${base}${c.href}`} className="block max-w-36 truncate text-muted hover:text-ink">{c.label}</Link> : <span className="truncate">{c.label}</span>}
              </li>
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
