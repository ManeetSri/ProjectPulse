"use client";
import { RotateCcw, Trash2 } from "lucide-react";
import { useState } from "react";
import { optionOf, TRASH_TYPES } from "@/lib/constants";
import { cleanupStorage } from "@/lib/cleanup";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { can, isWritable } from "@/lib/permissions";
import type { TrashRow } from "@/lib/types";
import { useFeedback } from "../feedback";
import { Badge, Button, Card, Empty, Notice, Status } from "../ui";
import { must, useRun } from "../use-run";
import { useLookups } from "../workspace-context";

type Retention = { recovery_days: number; auto_purge: boolean };
type Result = { id: string; ok: boolean; message: string };

export function TrashView({ rows, retention }: { rows: TrashRow[]; retention: Retention }) {
  const { ws, nameOf } = useLookups();
  const { run, busy } = useRun();
  const { prompt, confirm, toast } = useFeedback();
  const [type, setType] = useState("");
  const [term, setTerm] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [failures, setFailures] = useState<string[]>([]);
  const [days, setDays] = useState(String(retention.recovery_days));
  const writable = isWritable(ws);
  const purger = can(ws, "records.purge") && writable;
  const q = term.trim().toLowerCase();
  const shown = rows.filter((r) => (!type || r.type === type) && (!q || `${r.name} ${r.project_name ?? ""} ${r.deletion_reason ?? ""}`.toLowerCase().includes(q)));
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

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <input aria-label="Search trash" className="control !w-full sm:!w-64" placeholder="Search name, project or reason" value={term} onChange={(e) => setTerm(e.target.value)} />
        <select aria-label="Record type" className="control !w-auto" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">Type: all</option>{TRASH_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </select>
        <Button variant="primary" disabled={!chosen.length || busy} onClick={() => void bulk()}><RotateCcw size={14} />Restore selected ({chosen.length})</Button>
      </div>
      {failures.length > 0 && <Notice tone="warning">Could not restore: {failures.join("; ")}</Notice>}
      <Card flush title={`${shown.length} in trash`}>
        {shown.length === 0 ? <Empty title="Trash is empty" hint={rows.length ? "Nothing matches these filters." : "Deleted records you may restore will appear here."} /> : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr>
                <th><input type="checkbox" aria-label="Select all shown" className="size-4 accent-[var(--accent)]" disabled={!selectable.length}
                  checked={selectable.length > 0 && selectable.every((r) => picked.includes(r.id))} onChange={(e) => setPicked(e.target.checked ? selectable.map((r) => r.id) : [])} /></th>
                <th>Record</th><th>Type</th><th>Project</th><th>Deleted by</th><th>Deleted</th><th>Recovery</th><th><span className="sr-only">Actions</span></th>
              </tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id}>
                    <td><input type="checkbox" aria-label={`Select ${r.name}`} className="size-4 accent-[var(--accent)]" disabled={!writable} checked={picked.includes(r.id)}
                      onChange={(e) => setPicked(e.target.checked ? [...picked, r.id] : picked.filter((x) => x !== r.id))} /></td>
                    <td className="min-w-52"><span className="font-medium break-words">{r.name}</span>{r.deletion_reason && <p className="text-xs text-muted">“{r.deletion_reason}”</p>}</td>
                    <td><Status options={TRASH_TYPES} value={r.type} /></td>
                    <td className="whitespace-nowrap">{r.project_name ?? "—"}</td>
                    <td className="whitespace-nowrap">{nameOf(r.deleted_by) ?? "System"}</td>
                    <td className="whitespace-nowrap">{fmtDateTime(r.deleted_at, ws.profile.timezone)}</td>
                    <td>{r.blocker ? <Badge tone="warning">{r.blocker}</Badge> : <Badge tone="success">Restorable</Badge>}<p className="mt-0.5 text-xs whitespace-nowrap text-muted">purgeable from {fmtDate(r.purge_after, ws.profile.timezone)}</p></td>
                    <td className="text-right whitespace-nowrap">
                      <span className="inline-flex gap-1.5">
                        <Button small disabled={busy || !writable} title={r.blocker ?? undefined} onClick={() => void restore(r)}>Restore</Button>
                        {purger && <Button small variant="danger" disabled={busy || !r.can_purge} title={r.can_purge ? "Delete permanently" : "Still inside the recovery window"} aria-label={`Permanently delete ${r.name}`} onClick={() => void purge(r)}><Trash2 size={13} /></Button>}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title="Retention policy" className="max-w-2xl">
        <p className="mb-3 text-sm text-muted">Deleted records can be restored at any time until permanently deleted. Permanent deletion becomes possible after the recovery window.</p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col text-xs font-medium text-muted">Recovery window (days)
            <input type="number" min={1} max={3650} className="control mt-1 !w-32" value={days} disabled={!can(ws, "retention.manage") || !writable} onChange={(e) => setDays(e.target.value)} />
          </label>
          {can(ws, "retention.manage") && writable && (
            <Button variant="primary" disabled={busy || !(Number(days) >= 1 && Number(days) <= 3650)} onClick={() => void run((db) => must(db.rpc("set_retention", { p_workspace: ws.workspace.id, p_recovery_days: Number(days), p_auto_purge: retention.auto_purge })), "Retention saved")}>Save</Button>
          )}
        </div>
        <label className="mt-4 flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 size-4 accent-[var(--accent)]" checked={retention.auto_purge} disabled={busy || !can(ws, "retention.manage") || !writable}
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
