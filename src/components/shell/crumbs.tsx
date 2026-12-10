"use client";
import { ChevronLeft, ChevronRight } from "lucide-react";
import clsx from "clsx";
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
  // A phone has room for the page name only, so the way up is an arrow beside it.
  const parent = items.slice(0, -1).findLast((c) => c.href);
  // The full sidebar already names the workspace; the narrow one shows only its logo.
  const workspace = "hidden lg:group-data-[nav=rail]/shell:block";
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center">
      {parent && <Link href={`${base}${parent.href}`} aria-label={`Back to ${parent.label}`} title={`Back to ${parent.label}`} className="btn-icon -ml-1.5 grid size-9 shrink-0 place-items-center rounded-md text-muted hover:bg-hover hover:text-ink sm:hidden"><ChevronLeft size={18} aria-hidden /></Link>}
      <ol className="flex min-w-0 items-center gap-1 text-sm">
        <li className={clsx(workspace, "min-w-0 shrink")}><Link href={`${base}/overview`} className="block max-w-40 truncate text-muted hover:text-ink">{ws.workspace.name}</Link></li>
        {items.map((c, i) => {
          const last = i === items.length - 1;
          return (
            <Fragment key={i}>
              <li aria-hidden className={clsx("text-faint", i === 0 ? workspace : "hidden sm:block")}><ChevronRight size={13} /></li>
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
