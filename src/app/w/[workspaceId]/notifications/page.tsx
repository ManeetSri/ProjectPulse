import { NotificationList } from "@/components/features/notification-list";
import { PageHeader, textLink } from "@/components/ui";
import { getWorkspace, unwrap } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import type { Notification } from "@/lib/types";
import Link from "next/link";

export const metadata = { title: "Notifications" };

export default async function Notifications({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params;
  await getWorkspace(workspaceId);
  const db = await createClient();
  const items = unwrap<Notification[]>(await db.from("notifications").select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(200));
  return (
    <>
      <PageHeader title="Notifications" description="The latest 200 for this workspace." actions={<Link className={textLink} href={`/w/${workspaceId}/settings?tab=notifications`}>Notification preferences</Link>} />
      <NotificationList items={items} />
    </>
  );
}
