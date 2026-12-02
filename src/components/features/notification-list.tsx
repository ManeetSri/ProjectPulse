"use client";
import clsx from "clsx";
import { Check, Trash2 } from "lucide-react";
import Link from "next/link";
import { timeAgo } from "@/lib/format";
import type { Notification } from "@/lib/types";
import { Button, Card, Empty } from "../ui";
import { mustAffect, useRun } from "../use-run";
import { useWorkspace } from "../workspace-context";

export function NotificationList({ items }: { items: Notification[] }) {
  const ws = useWorkspace();
  const { run, busy } = useRun();
  const read = (id: string) => run((db) => mustAffect(db.from("notifications").update({ read_at: new Date().toISOString() }).eq("id", id).select("id")));
  const unread = items.filter((n) => !n.read_at);
  return (
    <Card flush title={`${unread.length} unread`} actions={
      <Button small disabled={busy || !unread.length} onClick={() => void run((db) => mustAffect(db.from("notifications").update({ read_at: new Date().toISOString() }).is("read_at", null).select("id")), "All marked read")}>Mark all read</Button>
    }>
      {items.length === 0 ? <Empty title="You're all caught up" /> : (
        <ul className="divide-y divide-line">
          {items.map((n) => (
            <li key={n.id} className={clsx("flex items-start gap-3 px-4 py-3", !n.read_at && "bg-accent-soft/40")}>
              <div className="min-w-0 flex-1">
                <Link href={n.link} onClick={() => { if (!n.read_at) void read(n.id); }} className={clsx("text-sm hover:underline", !n.read_at && "font-semibold")}>{n.title}</Link>
                {n.body && <p className="truncate text-sm text-muted">{n.body}</p>}
                <p className="text-xs text-muted">{timeAgo(n.created_at)} · {ws.memberships.find((m) => m.workspace.id === n.workspace_id)?.workspace.name}</p>
              </div>
              {!n.read_at && <button type="button" aria-label="Mark read" className="text-muted hover:text-ink" onClick={() => void read(n.id)}><Check size={16} /></button>}
              <button type="button" aria-label="Delete notification" className="text-muted hover:text-danger" onClick={() => void run((db) => mustAffect(db.from("notifications").delete().eq("id", n.id).select("id")))}><Trash2 size={15} /></button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
