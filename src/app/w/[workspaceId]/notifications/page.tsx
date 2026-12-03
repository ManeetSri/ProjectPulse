import { NotificationList } from "@/components/features/notification-list";
import { PageHeader, Tabs } from "@/components/ui";
import { getWorkspace, unwrap } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import type { Notification } from "@/lib/types";

export const metadata = { title: "Notifications" };

export default async function Notifications({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ view?: string }> }) {
  const { workspaceId } = await params;
  const { view = "all" } = await searchParams;
  await getWorkspace(workspaceId);
  const db = await createClient();
  let query = db.from("notifications").select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(200);
  if (view === "unread") query = query.is("read_at", null);
  return (
    <>
      <PageHeader title="Notifications" description="For this workspace." />
      <Tabs active={view} items={[["all", "All"], ["unread", "Unread"]].map(([key, label]) => ({ key, label, href: `/w/${workspaceId}/notifications?view=${key}` }))} />
      <NotificationList items={unwrap<Notification[]>(await query)} />
    </>
  );
}
