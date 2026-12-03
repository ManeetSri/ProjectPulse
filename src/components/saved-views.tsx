"use client";
import { Bookmark, Save, Star, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { useFeedback } from "./feedback";
import { menuItemClass, Popover } from "./menu";
import { buttonClass, IconButton } from "./ui";
import { friendlyError } from "./use-run";
import { useWorkspace } from "./workspace-context";

export type ViewConfig = { q: string; values: Record<string, string> };
type SavedView = { id: string; name: string; config: ViewConfig; is_default: boolean };

/** Named filter sets, private to the person who saved them, per workspace and page. */
export function SavedViews({ page, current, apply }: { page: "tasks" | "bugs"; current: ViewConfig; apply: (config: ViewConfig) => void }) {
  const ws = useWorkspace();
  const { toast, prompt, confirm } = useFeedback();
  const [views, setViews] = useState<SavedView[] | null>(null);
  const [active, setActive] = useState("");
  const applied = useRef(false);
  const latest = useRef(apply);
  useEffect(() => { latest.current = apply; });

  const read = useCallback(async () => {
    const { data, error } = await supabase().from("saved_views").select("id, name, config, is_default").eq("workspace_id", ws.workspace.id).eq("page", page).order("name");
    return error ? null : (data as SavedView[]);
  }, [ws.workspace.id, page]);
  const load = useCallback(async () => { const list = await read(); if (list) setViews(list); }, [read]);

  useEffect(() => {
    if (!ws.upToDate) return;
    void read().then((list) => {
      if (list) setViews(list);
      const preferred = list?.find((v) => v.is_default);
      if (preferred && !applied.current) { latest.current(preferred.config); setActive(preferred.id); }
      applied.current = true;
    });
  }, [read, ws.upToDate]);
  if (!ws.upToDate) return null;

  const change = async (work: PromiseLike<{ error: { message: string; code?: string } | null }>, done: string) => {
    const { error } = await work;
    if (error) return toast(error.code === "23505" ? "You already have a view with that name" : friendlyError(error), "error");
    toast(done);
    await load();
  };
  const table = () => supabase().from("saved_views");
  const save = async () => {
    const name = (await prompt({ title: "Save this view", body: "The current search and filters are stored for you only.", inputLabel: "View name", confirmLabel: "Save" }))?.trim();
    if (!name) return;
    await change(table().insert({ workspace_id: ws.workspace.id, page, name: name.slice(0, 60), config: current }), "View saved");
  };
  const chosen = views?.find((v) => v.id === active);

  return (
    <Popover label="Saved views" align="start" width={280} triggerClass={buttonClass()} trigger={<><Bookmark size={14} aria-hidden /><span className="max-w-32 truncate">{chosen?.name ?? "Views"}</span></>}>
      {(close) => (
        <div className="py-1">
          {views === null && <p className="px-3 py-2 text-xs text-muted">Loading…</p>}
          {views?.length === 0 && <p className="px-3 py-2 text-xs text-muted">No saved views yet.</p>}
          {views?.map((v) => (
            <div key={v.id} className="flex items-center gap-0.5 pr-1.5">
              <button type="button" role="menuitemradio" aria-checked={v.id === active} className={`${menuItemClass} min-w-0 flex-1`} onClick={() => { apply(v.config); setActive(v.id); close(); }}>
                <span className={`truncate ${v.id === active ? "font-semibold" : ""}`}>{v.name}</span>{v.is_default && <span className="text-[11px] text-faint">default</span>}
              </button>
              <IconButton label={v.is_default ? `Stop using ${v.name} by default` : `Use ${v.name} by default`} aria-pressed={v.is_default} onClick={() => void change(table().update({ is_default: !v.is_default }).eq("id", v.id), v.is_default ? "No default view" : "Default view set")}><Star size={13} className={v.is_default ? "fill-current text-warning" : undefined} /></IconButton>
              <IconButton label={`Replace ${v.name} with the current filters`} onClick={() => void change(table().update({ config: current }).eq("id", v.id), "View updated")}><Save size={13} /></IconButton>
              <IconButton label={`Delete ${v.name}`} danger onClick={async () => { if (await confirm({ title: `Delete the view “${v.name}”?`, body: "Only the saved filters are removed.", confirmLabel: "Delete", danger: true })) { if (active === v.id) setActive(""); await change(table().delete().eq("id", v.id), "View deleted"); } }}><Trash2 size={13} /></IconButton>
            </div>
          ))}
          <div className="mt-1 border-t border-line pt-1">
            <button type="button" role="menuitem" className={menuItemClass} onClick={() => { close(); void save(); }}>Save current filters as…</button>
            <button type="button" role="menuitem" className={menuItemClass} onClick={() => { apply({ q: "", values: {} }); setActive(""); close(); }}>Clear filters</button>
          </div>
        </div>
      )}
    </Popover>
  );
}
