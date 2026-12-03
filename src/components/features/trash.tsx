"use client";
import { RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { optionOf, TRASH_TYPES } from "@/lib/constants";
import { cleanupStorage } from "@/lib/cleanup";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { can, isWritable } from "@/lib/permissions";
import type { TrashRow } from "@/lib/types";
import { DataTable, type Column } from "../data-table";
import { SearchInput, Select, Toolbar } from "../toolbar";
import { useFeedback } from "../feedback";
import { Badge, Button, Card, Empty, Notice, Person, Status } from "../ui";
import { must, useRun } from "../use-run";
import { useLookups } from "../workspace-context";

type Retention = { recovery_days: number; auto_purge: boolean };
type Result = { id: string; ok: boolean; message: string };

export function TrashView({ rows, retention }: { rows: TrashRow[]; retention: Retention }) {
  const { ws, nameOf } = useLookups();
  const { run, busy } = useRun();
  const { prompt, confirm, toast } = useFeedback();
  const [type, setType] = useState("");
  const [by, setBy] = useState("");
  const [term, setTerm] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [failures, setFailures] = useState<string[]>([]);
  const [days, setDays] = useState(String(retention.recovery_days));
  const writable = isWritable(ws);
  const purger = can(ws, "records.purge") && writable;
  const q = term.trim().toLowerCase();
  const shown = rows.filter((r) => (!type || r.type === type) && (!by || r.deleted_by === by) && (!q || `${r.name} ${r.project_name ?? ""} ${r.deletion_reason ?? ""}`.toLowerCase().includes(q)));
  const selectable = shown.filter((r) => writable);
  const chosen = rows.filter((r) => picked.includes(r.id));

  const restore = async (row: TrashRow) => {
    await run(async (db) => {
      const note = await must<string>(db.rpc("restore_record", { p_type: row.type, p_id: row.id }));
      toast(note ? `Restored. ${note}` : "Restored");
    });
  };
  const bulk = () => run(async (db) => {
    const results = await must<Result[]>(db.rpc("bulk_restore", { p_items: chosen.map((r) => ({ type: r.type, id: r.id })) }));
    const failed = results.filter((r) => !r.ok);
    setFailures(failed.map((f) => `${rows.find((r) => r.id === f.id)?.name ?? f.id}: ${f.message}`));
    setPicked([]);
    toast(`Restored ${results.length - failed.length} of ${results.length}`, failed.length ? "error" : "success");
  });
  const purge = async (row: TrashRow) => {
    const typed = await prompt({ title: `Permanently delete ${row.name}?`, body: "This destroys the record and anything that belongs to it. It cannot be undone. The audit log keeps a trace.", inputLabel: 'Type DELETE to confirm', mustEqual: "DELETE", confirmLabel: "Delete forever", danger: true });
    if (typed === null) return;
    await run(async (db) => {
      await must(db.rpc("purge_record", { p_type: row.type, p_id: row.id, p_confirm: typed }));
      await cleanupStorage(ws.workspace.id);
    }, "Permanently deleted");
  };

  const toggle = (id: string, on: boolean) => setPicked((p) => (on ? [...p, id] : p.filter((x) => x !== id)));
  const actions = (r: TrashRow) => (
    <span className="inline-flex gap-1.5">
      <Button small disabled={busy || !writable} title={r.blocker ?? undefined} onClick={() => void restore(r)}><RotateCcw size={12} />Restore</Button>
      {purger && <Button small variant="danger" disabled={busy || !r.can_purge} title={r.can_purge ? "Delete permanently" : "Still inside the recovery window"} aria-label={`Permanently delete ${r.name}`} onClick={() => void purge(r)}><Trash2 size={13} /></Button>}
    </span>
  );
  const select = (r: TrashRow) => <input type="checkbox" aria-label={`Select ${r.name}`} className="check" disabled={!writable} checked={picked.includes(r.id)} onChange={(e) => toggle(r.id, e.target.checked)} />;
  const columns: Column<TrashRow>[] = [
    { key: "select", header: <input type="checkbox" aria-label="Select all shown" className="check" disabled={!selectable.length} checked={selectable.length > 0 && selectable.every((r) => picked.includes(r.id))} onChange={(e) => setPicked(e.target.checked ? selectable.map((r) => r.id) : [])} />, cell: select },
    { key: "name", header: "Item", sort: (r) => r.name.toLowerCase(), className: "w-full min-w-48", cell: (r) => <div className="max-w-md"><span className="font-medium break-words">{r.name}</span>{r.deletion_reason && <p className="text-xs text-faint">“{r.deletion_reason}”</p>}</div> },
    { key: "type", header: "Type", from: "md", sort: (r) => r.type, cell: (r) => <Status options={TRASH_TYPES} value={r.type} /> },
    { key: "project", header: "Project", from: "xl", sort: (r) => r.project_name ?? "~", cell: (r) => <span className="whitespace-nowrap text-muted">{r.project_name ?? "—"}</span> },
    { key: "by", header: "Deleted by", from: "lg", sort: (r) => nameOf(r.deleted_by) ?? "~", cell: (r) => <span className="whitespace-nowrap"><Person name={nameOf(r.deleted_by)} empty="System" /></span> },
    { key: "when", header: "Deleted", from: "lg", sort: (r) => r.deleted_at, cell: (r) => <span className="whitespace-nowrap">{fmtDateTime(r.deleted_at, ws.profile.timezone)}</span> },
    { key: "recovery", header: "Recovery", from: "2xl", sort: (r) => r.purge_after, cell: (r) => <div>{r.blocker ? <Badge tone="warning">{r.blocker}</Badge> : <Badge tone="success">Restorable</Badge>}<p className="mt-0.5 text-[11px] whitespace-nowrap text-faint">purgeable from {fmtDate(r.purge_after, ws.profile.timezone)}</p></div> },
    { key: "actions", header: <span className="sr-only">Actions</span>, className: "text-right whitespace-nowrap", cell: actions },
  ];
  const deleters = [...new Set(rows.map((r) => r.deleted_by).filter((x): x is string => !!x))];

  return (
    <div className="space-y-4">
      <div>
        <Toolbar end={<Button variant="primary" disabled={!chosen.length || busy} onClick={() => void bulk()}><RotateCcw size={14} />Restore selected ({chosen.length})</Button>}>
          <SearchInput value={term} onChange={setTerm} placeholder="Search trash" />
          <Select label="Type" value={type} onChange={setType} options={TRASH_TYPES} />
          <Select label="Deleted by" value={by} onChange={setBy} options={deleters.map((id) => ({ value: id, label: nameOf(id)! }))} />
        </Toolbar>
        {failures.length > 0 && <div className="mb-3"><Notice tone="warning">Could not restore: {failures.join("; ")}</Notice></div>}
        <DataTable label="Deleted items" rows={shown} columns={columns} rowKey={(r) => r.id} initialSort={{ key: "when", desc: true }}
          empty={<Empty icon={Trash2} title={rows.length ? "Nothing matches" : "Trash is empty"} hint={rows.length ? "Try clearing the filters." : "Deleted records you may restore will appear here."} />}
          card={(r) => <div className="flex items-start gap-2.5">{select(r)}<div className="min-w-0 flex-1"><p className="font-medium break-words">{r.name}</p><p className="text-[11px] text-faint">{nameOf(r.deleted_by) ?? "System"} · {fmtDateTime(r.deleted_at, ws.profile.timezone)}</p><div className="mt-1.5 flex flex-wrap items-center gap-2"><Status options={TRASH_TYPES} value={r.type} />{r.blocker && <Badge tone="warning">{r.blocker}</Badge>}</div><div className="mt-2">{actions(r)}</div></div></div>} />
      </div>
      <Card title="Retention policy" className="max-w-3xl">
        <p className="mb-3 text-[13px] text-muted">Deleted records can be restored at any time until permanently deleted. Permanent deletion becomes possible after the recovery window.</p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col text-xs font-medium text-muted">Recovery window (days)
            <input type="number" min={1} max={3650} className="control mt-1 !w-32" value={days} disabled={!can(ws, "retention.manage") || !writable} onChange={(e) => setDays(e.target.value)} />
          </label>
          {can(ws, "retention.manage") && writable && (
            <Button variant="primary" disabled={busy || !(Number(days) >= 1 && Number(days) <= 3650)} onClick={() => void run((db) => must(db.rpc("set_retention", { p_workspace: ws.workspace.id, p_recovery_days: Number(days), p_auto_purge: retention.auto_purge })), "Retention saved")}>Save</Button>
          )}
        </div>
        <label className="mt-4 flex items-start gap-2 text-[13px]">
          <input type="checkbox" className="check mt-0.5" checked={retention.auto_purge} disabled={busy || !can(ws, "retention.manage") || !writable}
            onChange={async (e) => {
              const on = e.target.checked;
              if (on && !(await confirm({ title: "Turn on automatic permanent deletion?", body: `Records in trash longer than ${retention.recovery_days} days will be destroyed by the scheduled job without further confirmation.`, confirmLabel: "Turn on", danger: true }))) return;
              await run((db) => must(db.rpc("set_retention", { p_workspace: ws.workspace.id, p_recovery_days: retention.recovery_days, p_auto_purge: on })), "Retention saved");
            }} />
          <span>Delete automatically after the window<span className="block text-muted">Off by default. Also requires the optional scheduled job (supabase/optional/retention_cron.sql).</span></span>
        </label>
        {purger && (
          <div className="mt-4 border-t border-line pt-3">
            <Button disabled={busy} onClick={() => void run(async (db) => {
              await must(db.rpc("queue_orphans", { p_workspace: ws.workspace.id }));
              const result = await cleanupStorage(ws.workspace.id);
              if (!result.configured && result.pending) toast("Add SUPABASE_SECRET_KEY on the server to remove queued files", "error");
              else toast(result.removed ? `Removed ${result.removed} unused file(s)` : "No unused files found");
            })}>Clean up unused files</Button>
          </div>
        )}
      </Card>
    </div>
  );
}
