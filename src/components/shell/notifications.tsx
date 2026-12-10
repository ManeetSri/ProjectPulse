"use client";
import { plainWords } from "@/lib/glossary";
import { TimeAgo } from "../time-ago";
import clsx from "clsx";
import { Bell, BellOff, Settings } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { play } from "@/lib/sound";
import { supabase } from "@/lib/supabase/client";
import type { Notification } from "@/lib/types";
import { useFeedback } from "../feedback";
import { Popover } from "../menu";
import { CATEGORIES, categoryOf, needsAttention, PRIORITY_TAG, priorityOf } from "../notification-meta";
import { Segmented } from "../toolbar";
import { Badge, Button, Empty, iconButtonClass, textLink } from "../ui";
import { useWorkspace } from "../workspace-context";

/** Unread things that need a decision come first; everything else stays in time order. */
function groupsOf(items: Notification[]): [string, Notification[]][] {
  const first = items.filter((n) => !n.read_at && needsAttention(n));
  const rest = items.filter((n) => !first.includes(n));
  return ([["Needs attention", first], [first.length ? "Everything else" : "Latest", rest]] as [string, Notification[]][]).filter(([, list]) => list.length);
}

export function NotificationBell({ initialUnread }: { initialUnread: number }) {
  const ws = useWorkspace();
  const router = useRouter();
  const [unread, setUnread] = useState(initialUnread);
  const [items, setItems] = useState<Notification[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const known = useRef<number | null>(initialUnread);
  const [urgent, setUrgent] = useState(false);
  const [ring, setRing] = useState(0);
  const { toast } = useFeedback();
  const [fromServer, setFromServer] = useState(initialUnread);
  if (fromServer !== initialUnread) { setFromServer(initialUnread); setUnread(initialUnread); }
  useEffect(() => { known.current = initialUnread; }, [initialUnread]);

  const count = useCallback(async () => {
    const db = supabase();
    // Someone removed while a page is open is moved off it at the next check.
    const access = await db.rpc("my_access", { p_workspace: ws.workspace.id });
    if (!access.error && access.data === null) { router.push("/workspaces?notice=no-access"); return; }
    const { data, count: n } = await db.from("notifications").select("id, title, link, priority", { count: "exact" })
      .eq("workspace_id", ws.workspace.id).is("read_at", null).order("created_at", { ascending: false }).limit(20);
    if (n === null) return;
    const latest = (data ?? []) as Pick<Notification, "id" | "title" | "link" | "priority">[];
    setUrgent(latest.some(needsAttention));
    // Only what arrived since the last check is announced; routine updates just move the counter.
    if (known.current !== null && n > known.current) {
      const arrived = latest.slice(0, n - known.current).filter(needsAttention);
      setRing((r) => r + 1);
      if (arrived.length) {
        play("notify");
        const first = arrived[0];
        toast(arrived.length === 1 ? first.title : `${arrived.length} notifications need your attention`, arrived.some((x) => x.priority === "critical") ? "warning" : "info",
          { label: "Open", run: () => router.push(arrived.length === 1 && first.link ? first.link : `/w/${ws.workspace.id}/notifications`) });
      }
      router.refresh();
    }
    known.current = n;
    setUnread(n);
  }, [ws.workspace.id, router, toast]);
  useEffect(() => {
    const first = setTimeout(() => void count(), 0);
    const timer = setInterval(() => { if (!document.hidden) void count(); }, 60_000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [count]);

  const load = useCallback(async (which: "all" | "unread") => {
    let query = supabase().from("notifications").select("*").eq("workspace_id", ws.workspace.id).order("created_at", { ascending: false }).limit(15);
    if (which === "unread") query = query.is("read_at", null);
    const { data, error } = await query;
    setFailed(!!error);
    setItems((data ?? []) as Notification[]);
    void count();
  }, [ws.workspace.id, count]);

  const markRead = async (id?: string) => {
    let q = supabase().from("notifications").update({ read_at: new Date().toISOString() }).eq("workspace_id", ws.workspace.id).is("read_at", null);
    if (id) q = q.eq("id", id);
    // The bell answers at once; the saved state replaces this a moment later.
    const read_at = new Date().toISOString();
    setItems((list) => list?.map((n) => (!id || n.id === id ? { ...n, read_at: n.read_at ?? read_at } : n)) ?? null);
    setUnread((n) => (id ? Math.max(0, n - 1) : 0));
    known.current = null;
    const { error } = await q;
    if (error) toast("Could not mark as read. Please try again.", "error");
    await load(filter);
    router.refresh();
  };

  return (
    <Popover label={`Notifications, ${unread} unread${urgent ? ", some need attention" : ""}`} width={380} onOpen={() => { setItems(null); void load(filter); }} triggerClass={clsx(iconButtonClass, "relative !size-8", unread > 0 && "!text-ink")}
      trigger={<>
        <Bell key={ring} size={17} aria-hidden className={clsx(ring > 0 && "bell-ring", urgent && unread > 0 && "text-danger")} />
        {unread > 0 && <span aria-hidden className={clsx("absolute -top-0.5 -right-1 min-w-4 rounded-full border border-bg px-1 text-center text-[11px] leading-3.5 font-bold", urgent ? "bg-danger text-danger-fg" : "bg-accent text-accent-fg")}>{unread > 99 ? "99+" : unread}</span>}
      </>}>
      {(close) => (
        <>
          <div className="border-b border-line px-3 pt-1.5 pb-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Notifications</h2>
              <Link href={`/w/${ws.workspace.id}/settings?tab=notifications`} onClick={close} aria-label="Notification settings" title="Notification settings" className={clsx(iconButtonClass, "-mr-1.5")}><Settings size={15} aria-hidden /></Link>
            </div>
            <div className="flex items-center justify-between gap-2">
              <Segmented label="Show" value={filter} onChange={(v) => { setFilter(v); setItems(null); void load(v); }} options={[{ value: "all", label: "All" }, { value: "unread", label: "Unread", count: unread }]} />
              <Button variant="ghost" small disabled={unread === 0} onClick={() => void markRead()}>Mark all read</Button>
            </div>
          </div>
          <div className="max-h-[min(24rem,60dvh)] overflow-y-auto">
            {items === null && <div className="space-y-3 p-3" role="status"><span className="sr-only">Loading notifications…</span>{[0, 1, 2].map((i) => <div key={i} className="skeleton h-10" />)}</div>}
            {items && failed && <Empty compact title="Notifications could not be loaded" action={<Button small onClick={() => void load(filter)}>Try again</Button>} />}
            {items && !failed && items.length === 0 && <Empty compact icon={BellOff} title={filter === "unread" ? "No unread notifications" : "No notifications yet"} />}
            {items && !failed && groupsOf(items).map(([label, list]) => (
              <section key={label} aria-label={label}>
                <h3 className="sticky top-0 border-b border-line bg-surface-2 px-3 py-1 text-xs font-semibold text-muted">{label}</h3>
                {list.map((n) => {
                  const category = CATEGORIES[categoryOf(n.type)];
                  const tag = PRIORITY_TAG[priorityOf(n)];
                  return (
                    <Link key={n.id} href={n.link || `/w/${ws.workspace.id}/notifications`} onClick={() => { close(); if (!n.read_at) void markRead(n.id); }}
                      className={clsx("flex gap-2.5 border-b border-line px-3 py-2.5 hover:bg-hover focus-visible:bg-hover", !n.read_at && "bg-accent-soft/40",
                        !n.read_at && priorityOf(n) === "critical" && "border-l-2 border-l-danger")}>
                      <category.icon size={15} className="mt-0.5 shrink-0 text-faint" aria-label={category.label} />
                      <span className="min-w-0 flex-1">
                        <span className={clsx("block text-sm break-words", !n.read_at && "font-semibold")}>{plainWords(n.title)}</span>
                        {n.body && <span className="block truncate text-xs text-muted">{n.body}</span>}
                        <span className="flex flex-wrap items-center gap-1.5 text-xs text-faint"><TimeAgo value={n.created_at} />{tag && !n.read_at && <Badge tone={tag.tone}>{tag.label}</Badge>}</span>
                      </span>
                      {!n.read_at && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-accent" aria-label="Unread" role="img" />}
                    </Link>
                  );
                })}
              </section>
            ))}
          </div>
          <div className="border-t border-line px-3 py-2 text-center"><Link href={`/w/${ws.workspace.id}/notifications`} onClick={close} className={textLink}>View all notifications</Link></div>
        </>
      )}
    </Popover>
  );
}
