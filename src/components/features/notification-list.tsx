"use client";
import { plainWords } from "@/lib/glossary";
import { TimeAgo } from "../time-ago";
import clsx from "clsx";
import { BellOff, Check, CheckCheck, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { dateKey, fmtDate, todayIn, addDays } from "@/lib/format";
import type { Notification } from "@/lib/types";
import { CATEGORIES, categoryOf, needsAttention, PRIORITY_TAG, priorityOf, type Category } from "../notification-meta";
import { useLive } from "../live";
import { Select, Segmented, Toolbar } from "../toolbar";
import { Badge, Button, Empty, IconButton } from "../ui";
import { mustAffect, useRun } from "../use-run";
import { useWorkspace } from "../workspace-context";

export function NotificationList({ items: source }: { items: Notification[] }) {
  const ws = useWorkspace();
  const items = useLive("notifications", source);
  const { run, busy } = useRun();
  const [show, setShow] = useState<"all" | "unread" | "attention">("all");
  const [category, setCategory] = useState("");
  const zone = ws.profile.timezone;
  const today = todayIn(zone);
  const seen = (id: string) => ({ table: "notifications", id, patch: { read_at: new Date().toISOString() } });
  const read = (id: string) => run((db) => mustAffect(db.from("notifications").update({ read_at: new Date().toISOString() }).eq("id", id).select("id")), undefined, { optimistic: seen(id) });
  const unread = items.filter((n) => !n.read_at);
  const present = [...new Set(items.map((n) => categoryOf(n.type)))] as Category[];
  const attention = unread.filter(needsAttention);
  const shown = items.filter((n) => (show === "all" || (show === "unread" ? !n.read_at : !n.read_at && needsAttention(n))) && (!category || categoryOf(n.type) === category));
  const groups = new Map<string, Notification[]>();
  for (const n of shown) { const day = dateKey(n.created_at, zone); groups.set(day, [...(groups.get(day) ?? []), n]); }
  const dayLabel = (day: string) => (day === today ? "Today" : day === addDays(today, -1) ? "Yesterday" : fmtDate(day));
  return (
    <div className="max-w-3xl">
      <Toolbar end={<Button disabled={busy || !unread.length} onClick={() => void run((db) => mustAffect(db.from("notifications").update({ read_at: new Date().toISOString() }).eq("workspace_id", ws.workspace.id).is("read_at", null).select("id")), "All marked read", { optimistic: unread.map((n) => seen(n.id)) })}><CheckCheck size={14} />Mark all read</Button>}>
        <Segmented label="Show" value={show} onChange={setShow} options={[{ value: "all", label: "All", count: items.length }, { value: "unread", label: "Unread", count: unread.length }, { value: "attention", label: "Needs attention", count: attention.length }]} />
        <Select label="Category" value={category} onChange={setCategory} options={present.map((c) => ({ value: c, label: CATEGORIES[c].label }))} />
      </Toolbar>
      {shown.length === 0 ? <div className="card"><Empty icon={BellOff} title={items.length ? "Nothing in this filter" : "You're all caught up"} hint={items.length ? undefined : "Assignments, mentions, meetings and reminders appear here."} /></div> : (
        <div className="space-y-4">
          {[...groups].map(([day, list]) => (
            <section key={day}>
              <h2 className="mb-1.5 text-xs font-semibold text-muted">{dayLabel(day)}</h2>
              <ul className="card divide-y divide-line overflow-hidden">
                {list.map((n) => {
                  const Icon = CATEGORIES[categoryOf(n.type)].icon;
                  return (
                    <li key={n.id} className={clsx("flex items-start gap-3 px-3.5 py-2.5", !n.read_at && "bg-accent-soft/40", !n.read_at && priorityOf(n) === "critical" && "border-l-2 border-l-danger")}>
                      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border border-line bg-surface text-muted"><Icon size={14} aria-label={CATEGORIES[categoryOf(n.type)].label} /></span>
                      <div className="min-w-0 flex-1">
                        <Link href={n.link || `/w/${ws.workspace.id}/notifications`} onClick={() => { if (!n.read_at) void read(n.id); }} className={clsx("text-[13px] hover:text-accent-text", !n.read_at && "font-semibold")}>{plainWords(n.title)}</Link>
                        {n.body && <p className="truncate text-xs text-muted">{n.body}</p>}
                        <p className="flex flex-wrap items-center gap-1.5 text-[11px] text-faint"><TimeAgo value={n.created_at} /><span>· {CATEGORIES[categoryOf(n.type)].label}</span>{!n.read_at && <span>· Unread</span>}{PRIORITY_TAG[priorityOf(n)] && <Badge tone={PRIORITY_TAG[priorityOf(n)]!.tone}>{PRIORITY_TAG[priorityOf(n)]!.label}</Badge>}</p>
                      </div>
                      {!n.read_at && <IconButton label="Mark read" onClick={() => void read(n.id)}><Check size={15} /></IconButton>}
                      <IconButton label="Delete notification" danger onClick={() => void run((db) => mustAffect(db.from("notifications").delete().eq("id", n.id).select("id")), undefined, { optimistic: { table: "notifications", id: n.id, remove: true } })}><Trash2 size={14} /></IconButton>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
