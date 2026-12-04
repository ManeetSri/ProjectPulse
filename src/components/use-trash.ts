"use client";
import { can } from "@/lib/permissions";
import { useFeedback } from "./feedback";
import { must, useRun } from "./use-run";
import { useWorkspace } from "./workspace-context";

/** Moves a record to trash after asking for an optional reason. Resolves true when it happened. */
export function useTrash() {
  const { prompt } = useFeedback();
  const { run, busy } = useRun();
  const ws = useWorkspace();
  async function trash(type: string, id: string, name: string, note?: string) {
    const reason = await prompt({
      title: `Move ${name} to trash?`, body: `${note ?? "It disappears from views and reports."} ${can(ws, "trash.restore") ? "It can be restored from Trash." : "Only a workspace admin can restore it."}`,
      inputLabel: "Reason (optional)", confirmLabel: "Move to trash", danger: true,
    });
    if (reason === null) return false;
    return run((db) => must(db.rpc("soft_delete", { p_type: type, p_id: id, p_reason: reason })), "Moved to trash", { optimistic: { table: `${type}s`, id, remove: true } });
  }
  return { trash, busy };
}
