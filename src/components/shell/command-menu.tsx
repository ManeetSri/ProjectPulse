"use client";
import clsx from "clsx";
import { Bug, CornerDownLeft, FolderKanban, ListTodo, Loader2, Search, Video, X, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BUG_STATUSES, CLIENT_BUG_LABELS, MEETING_STATUSES, PROJECT_STATUSES, ROLES, TASK_STATUSES, optionOf } from "@/lib/constants";
import { fmtDateTime } from "@/lib/format";
import { canVisit, isClient, isTeam } from "@/lib/permissions";
import { supabase } from "@/lib/supabase/client";
import { Modal } from "../feedback";
import { Avatar, IconButton, Status } from "../ui";
import { useWorkspace } from "../workspace-context";
import { WorkspaceLogo } from "../workspace-logo";
import { useCreate } from "./create";
import { destinations } from "./nav";

type Item = { id: string; group: string; label: string; meta?: string; icon?: LucideIcon; lead?: ReactNode; badge?: ReactNode; run: () => void };
type Remote = {
  tasks: { id: string; key: string; title: string; status: string; project_id: string }[];
  bugs: { id: string; key: string; title: string; status: string; project_id: string }[];
  meetings: { id: string; title: string; status: string; starts_at: string }[];
  error?: boolean;
};

/** Search and commands. Results come from the same permission-filtered queries as the pages. */
export function CommandMenu({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const router = useRouter();
  const { items: creatable, create } = useCreate();
  const [term, setTerm] = useState("");
  const [found, setFound] = useState<{ query: string; results: Remote } | null>(null);
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  // Strip characters that have meaning inside a PostgREST filter expression.
  const query = term.replace(/[,()*%\\:"]/g, " ").trim();

  // Earlier results stay on screen while the next search runs.
  const remote = query.length < 2 ? null : found?.results ?? null;
  const loading = query.length >= 2 && found?.query !== query;

  useEffect(() => {
    if (query.length < 2) return;
    let live = true;
    const timer = setTimeout(async () => {
      const db = supabase(), id = ws.workspace.id;
      const [tasks, bugs, meetings] = await Promise.all([
        isTeam(ws) ? db.from("tasks").select("id, key, title, status, project_id").eq("workspace_id", id).or(`title.ilike.%${query}%,key.ilike.%${query}%`).limit(6) : Promise.resolve({ data: [], error: null }),
        db.from("bugs").select("id, key, title, status, project_id").eq("workspace_id", id).or(`title.ilike.%${query}%,key.ilike.%${query}%`).limit(6),
        db.from("meetings").select("id, title, status, starts_at").eq("workspace_id", id).ilike("title", `%${query}%`).order("starts_at", { ascending: false }).limit(5),
      ]);
      if (!live) return;
      setFound({ query, results: { tasks: tasks.data ?? [], bugs: bugs.data ?? [], meetings: meetings.data ?? [], error: !!(tasks.error || bugs.error || meetings.error) } });
    }, 220);
    return () => { live = false; clearTimeout(timer); };
  }, [query, ws]);

  const results = useMemo(() => {
    const base = `/w/${ws.workspace.id}`, q = term.trim().toLowerCase();
    const has = (text: string) => !q || text.toLowerCase().includes(q);
    const go = (href: string) => () => { onClose(); router.push(href); };
    const projectName = (id: string) => ws.projects.find((p) => p.id === id)?.name;
    const out: Item[] = [];
    if (q) {
      out.push(...ws.projects.filter((p) => has(`${p.name} ${p.key}`)).slice(0, 6).map((p) => ({ id: p.id, group: "Projects", label: p.name, meta: p.key, icon: FolderKanban, badge: <Status options={PROJECT_STATUSES} value={p.status} />, run: go(`${base}/projects/${p.id}`) })));
      out.push(...(remote?.tasks ?? []).map((t) => ({ id: t.id, group: "Tasks", label: t.title, meta: `${t.key} · ${projectName(t.project_id) ?? ""}`, icon: ListTodo, badge: <Status options={TASK_STATUSES} value={t.status} />, run: go(`${base}/tasks/${t.id}`) })));
      out.push(...(remote?.bugs ?? []).map((b) => ({ id: b.id, group: "Bugs", label: b.title, meta: `${b.key} · ${projectName(b.project_id) ?? ""}`, icon: Bug, badge: <Status options={isClient(ws) ? BUG_STATUSES.map((o) => ({ ...o, label: CLIENT_BUG_LABELS[o.value] ?? o.label })) : BUG_STATUSES} value={b.status} />, run: go(`${base}/bugs/${b.id}`) })));
      out.push(...(remote?.meetings ?? []).map((m) => ({ id: m.id, group: "Meetings", label: m.title, meta: fmtDateTime(m.starts_at, ws.profile.timezone), icon: Video, badge: <Status options={MEETING_STATUSES} value={m.status} />, run: go(`${base}/meetings/${m.id}`) })));
      if (canVisit(ws, "team")) out.push(...ws.members.filter((m) => has(`${m.name} ${m.email}`)).slice(0, 5).map((m) => ({ id: m.user_id, group: "Members", label: m.name, meta: `${optionOf(ROLES, m.role).label} · ${m.email}`, lead: <Avatar name={m.name} size={18} />, run: go(`${base}/team?member=${m.user_id}`) })));
      out.push(...ws.memberships.filter((m) => has(m.workspace.name)).slice(0, 5).map((m) => ({ id: `ws-${m.workspace.id}`, group: "Workspaces", label: m.workspace.name, meta: optionOf(ROLES, m.role).label, lead: <WorkspaceLogo workspace={m.workspace} size={18} />, run: go(`/w/${m.workspace.id}/overview`) })));
    }
    out.push(...creatable.filter((c) => has(c.label)).map((c) => ({ id: `new-${c.kind}`, group: "Create", label: c.label, icon: c.icon, run: () => { onClose(); create(c.kind); } })));
    // Older names still find the page they moved to.
    out.push(...destinations(ws).filter((d) => has(`${d.label} ${d.words}`)).map((d) => ({ id: `go-${d.section}`, group: "Go to", label: d.label, icon: d.icon, run: go(`${base}/${d.to}`) })));
    return out;
  }, [term, remote, ws, creatable, create, onClose, router]);

  useEffect(() => { list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" }); }, [active]);
  const at = Math.min(active, Math.max(0, results.length - 1));

  return (
    <Modal title="Search and commands" variant="command" onClose={onClose}>
      <div className="sticky top-0 z-10 flex items-center gap-2.5 border-b border-line bg-surface px-3.5">
        <Search size={16} className="shrink-0 text-faint" aria-hidden />
        <input autoFocus role="combobox" aria-expanded aria-controls="command-results" aria-activedescendant={results[at] ? `cmd-${at}` : undefined} aria-label="Search this workspace"
          className="h-12 w-full bg-transparent text-sm outline-none" placeholder="Search or jump to…" value={term} onChange={(e) => { setTerm(e.target.value); setActive(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setActive((at + (e.key === "ArrowDown" ? 1 : -1) + results.length) % Math.max(1, results.length)); }
            if (e.key === "Enter") { e.preventDefault(); results[at]?.run(); }
          }} />
        {loading && <Loader2 size={15} className="shrink-0 animate-spin text-faint" aria-label="Searching" />}
        <kbd className="shrink-0 rounded border border-line px-1 text-xs text-faint pointer-coarse:hidden">Esc</kbd>
        <IconButton label="Close search" className="-mr-2 sm:hidden" onClick={onClose}><X size={18} aria-hidden /></IconButton>
      </div>
      <p className="sr-only" role="status">{loading ? "Searching" : term.trim() ? `${results.length} ${results.length === 1 ? "result" : "results"}` : ""}</p>
      <div ref={list} id="command-results" role="listbox" aria-label="Results" className="max-h-[55dvh] overflow-y-auto p-1.5 max-sm:max-h-none">
        {remote?.error && <p className="px-2 py-1.5 text-xs text-danger" role="alert">Some results could not be loaded.</p>}
        {results.length === 0 && !loading && <p className="px-2 py-8 text-center text-sm text-muted">No matches for “{term.trim()}”.</p>}
        {term.trim().length === 1 && <p className="px-2 py-1 text-xs text-faint">Type one more character to search tasks, bugs and meetings.</p>}
        {results.map((r, i) => (
          <div key={r.id}>
            {results[i - 1]?.group !== r.group && <p className="px-2 pt-2 pb-1 text-xs font-medium text-faint uppercase">{r.group}</p>}
            <div id={`cmd-${i}`} role="option" aria-selected={i === at} data-index={i} onMouseMove={() => setActive(i)} onClick={r.run}
              className={clsx("flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm pointer-coarse:min-h-11", i === at && "bg-selected")}>
              <span className="flex w-5 shrink-0 justify-center text-faint">{r.lead ?? (r.icon && <r.icon size={15} aria-hidden />)}</span>
              <span className="min-w-0 flex-1"><span className="block truncate">{r.label}</span>{r.meta && <span className="block truncate text-xs text-faint">{r.meta}</span>}</span>
              {r.badge}
              {i === at && <CornerDownLeft size={13} className="shrink-0 text-faint" aria-hidden />}
            </div>
          </div>
        ))}
      </div>
      <p aria-hidden className="flex gap-4 border-t border-line px-3.5 py-1.5 text-xs text-faint pointer-coarse:hidden"><span>↑ ↓ to move</span><span>Enter to open</span><span>Esc to close</span></p>
    </Modal>
  );
}
