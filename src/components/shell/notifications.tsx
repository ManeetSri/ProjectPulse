"use client";
import { TimeAgo } from "../time-ago";
import clsx from "clsx";
import { Bell, BellOff } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { play } from "@/lib/sound";
import { supabase } from "@/lib/supabase/client";
import type { Notification } from "@/lib/types";
import { useFeedback } from "../feedback";
import { Popover } from "../menu";
import { CATEGORIES, categoryOf } from "../notification-meta";
import { Segmented } from "../toolbar";
import { Button, Empty, iconButtonClass, textLink } from "../ui";
import { useWorkspace } from "../workspace-context";

export function NotificationBell({ initialUnread }: { initialUnread: number }) {
  const ws = useWorkspace();
  const router = useRouter();
  const [unread, setUnread] = useState(initialUnread);
  const [items, setItems] = useState<Notification[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const known = useRef<number | null>(initialUnread);
  const { toast } = useFeedback();
  const [fromServer, setFromServer] = useState(initialUnread);
  if (fromServer !== initialUnread) { setFromServer(initialUnread); setUnread(initialUnread); }
  useEffect(() => { known.current = initialUnread; }, [initialUnread]);

  const count = useCallback(async () => {
    const db = supabase();
    // Someone removed while a page is open is moved off it at the next check.
    const access = await db.rpc("my_access", { p_workspace: ws.workspace.id });
    if (!access.error && access.data === null) { router.push("/workspaces?notice=no-access"); return; }
    const { count: n } = await db.from("notifications").select("id", { count: "exact", head: true }).eq("workspace_id", ws.workspace.id).is("read_at", null);
    if (n === null) return;
    // A gentle tone only when something new has arrived since the last check.
    if (known.current !== null && n > known.current) { play("notify"); toast(n - known.current === 1 ? "You have a new notification" : `You have ${n - known.current} new notifications`, "info"); }
    known.current = n;
    setUnread(n);
  }, [ws.workspace.id, router, toast]);
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) void count(); }, 60_000);
    return () => clearInterval(timer);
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
    <Popover label={`Notifications, ${unread} unread`} width={380} onOpen={() => { setItems(null); void load(filter); }} triggerClass={clsx(iconButtonClass, "relative !size-8")}
      trigger={<><Bell size={16} aria-hidden />{unread > 0 && <span aria-hidden className="absolute top-0.5 right-0 min-w-3.5 rounded-full bg-accent px-1 text-center text-[9px] leading-3.5 font-semibold text-accent-fg">{unread > 99 ? "99+" : unread}</span>}</>}>
      {(close) => (
        <>
          <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
            <Segmented label="Show" value={filter} onChange={(v) => { setFilter(v); setItems(null); void load(v); }} options={[{ value: "all", label: "All" }, { value: "unread", label: "Unread", count: unread }]} />
            <Button variant="ghost" small disabled={unread === 0} onClick={() => void markRead()}>Mark all read</Button>
          </div>
          <div className="max-h-96 overflow-y-auto">
            {items === null && <div className="space-y-3 p-3" role="status"><span className="sr-only">Loading notifications…</span>{[0, 1, 2].map((i) => <div key={i} className="skeleton h-10" />)}</div>}
            {items && failed && <Empty compact title="Notifications could not be loaded" action={<Button small onClick={() => void load(filter)}>Try again</Button>} />}
            {items && !failed && items.length === 0 && <Empty compact icon={BellOff} title={filter === "unread" ? "No unread notifications" : "No notifications yet"} />}
            {items?.map((n) => {
              const Icon = CATEGORIES[categoryOf(n.type)].icon;
              return (
                <Link key={n.id} href={n.link || `/w/${ws.workspace.id}/notifications`} onClick={() => { close(); if (!n.read_at) void markRead(n.id); }}
                  className="flex gap-2.5 border-b border-line px-3 py-2.5 last:border-0 hover:bg-hover focus-visible:bg-hover">
                  <Icon size={15} className="mt-0.5 shrink-0 text-faint" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className={clsx("block text-[13px]", !n.read_at && "font-semibold")}>{n.title}</span>
                    {n.body && <span className="block truncate text-xs text-muted">{n.body}</span>}
                    <span className="block text-[11px] text-faint"><TimeAgo value={n.created_at} /></span>
                  </span>
                  {!n.read_at && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-accent" aria-label="Unread" role="img" />}
                </Link>
              );
            })}
          </div>
          <div className="border-t border-line px-3 py-2 text-center"><Link href={`/w/${ws.workspace.id}/notifications`} onClick={close} className={textLink}>View all notifications</Link></div>
        </>
      )}
    </Popover>
  );
}
