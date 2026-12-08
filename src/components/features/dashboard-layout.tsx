"use client";
import clsx from "clsx";
import { ArrowDown, ArrowUp, SlidersHorizontal } from "lucide-react";
import { useState, type ReactNode } from "react";
import { saveDashboard, type DashboardLayout } from "@/lib/dashboard-prefs";
import { Modal } from "../feedback";
import { Button, Card, Empty, IconButton } from "../ui";
import { useRun } from "../use-run";
import { useLookups } from "../workspace-context";

export type Widget = { id: string; title: string; span: 1 | 2 | 3; node: ReactNode };
const SPAN = { 1: "", 2: "xl:col-span-2", 3: "xl:col-span-3" };

/** Saved order first; widgets added later keep their default position at the end. */
function arrange(widgets: Widget[], order: string[] = []) {
  const known = order.map((id) => widgets.find((w) => w.id === id)).filter((w): w is Widget => !!w);
  return [...known, ...widgets.filter((w) => !order.includes(w.id))];
}

export function DashboardGrid({ widgets, layout }: { widgets: Widget[]; layout: DashboardLayout }) {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const [draft, setDraft] = useState<{ order: string[]; hidden: string[] } | null>(null);
  const ordered = arrange(widgets, layout.order);
  const shown = ordered.filter((w) => !layout.hidden?.includes(w.id));
  const open = () => setDraft({ order: ordered.map((w) => w.id), hidden: layout.hidden ?? [] });
  const move = (index: number, by: -1 | 1) => {
    const order = [...draft!.order];
    [order[index], order[index + by]] = [order[index + by], order[index]];
    setDraft({ ...draft!, order });
  };
  const save = async (next: Pick<DashboardLayout, "order" | "hidden">, message: string) => {
    if (await run((db) => saveDashboard(db, ws.workspace.id, { ...layout, ...next }), message)) setDraft(null);
  };
  return (
    <>
      {ws.upToDate && <div className="mb-2 flex justify-end"><Button variant="ghost" small onClick={open}><SlidersHorizontal size={13} />Choose what shows here</Button></div>}
      {shown.length === 0 ? <Card><Empty title="Every widget is hidden" action={<Button onClick={open}>Choose what shows here</Button>} /></Card> : (
        <div className="grid grid-flow-row-dense grid-cols-1 items-start gap-4 xl:grid-cols-3">
          {shown.map((w) => <div key={w.id} data-widget={w.id} className={clsx("min-w-0", SPAN[w.span])}>{w.node}</div>)}
        </div>
      )}
      {draft && (
        <Modal title="Choose what shows here" description="Saved for you, in this workspace." onClose={() => setDraft(null)}>
          <ul className="divide-y divide-line rounded-md border border-line">
            {draft.order.map((id, i) => {
              const w = widgets.find((x) => x.id === id)!;
              const visible = !draft.hidden.includes(id);
              return (
                <li key={id} className="flex items-center gap-2 px-3 py-1.5">
                  <label className="flex min-w-0 flex-1 items-center gap-2 text-[13px]"><input type="checkbox" className="check" checked={visible} onChange={() => setDraft({ ...draft, hidden: visible ? [...draft.hidden, id] : draft.hidden.filter((h) => h !== id) })} /><span className="truncate">{w.title}</span></label>
                  <IconButton label={`Move ${w.title} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={14} /></IconButton>
                  <IconButton label={`Move ${w.title} down`} disabled={i === draft.order.length - 1} onClick={() => move(i, 1)}><ArrowDown size={14} /></IconButton>
                </li>
              );
            })}
          </ul>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button className="mr-auto" disabled={busy} onClick={() => void save({ order: [], hidden: [] }, "Default layout restored")}>Restore defaults</Button>
            <Button onClick={() => setDraft(null)}>Cancel</Button>
            <Button variant="primary" disabled={busy} onClick={() => void save(draft, "Layout saved")}>Save layout</Button>
          </div>
        </Modal>
      )}
    </>
  );
}
