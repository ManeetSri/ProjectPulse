import { NewMeetingButton } from "@/components/dialogs/meeting-dialog";
import { ActionItems, Agenda, MeetingCalendar, MeetingTable } from "@/components/features/meetings";
import { PageHeader, Tabs } from "@/components/ui";
import { fetchAll, getWorkspace, unwrap } from "@/lib/data";
import { todayIn } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import type { ActionItem, Meeting } from "@/lib/types";

export const metadata = { title: "Meetings & Calendar" };

export default async function Meetings({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ view?: string; month?: string }> }) {
  const { workspaceId } = await params;
  const { view = "calendar", month: wanted } = await searchParams;
  const ctx = await getWorkspace(workspaceId);
  const db = await createClient();
  const month = wanted && /^\d{4}-(0[1-9]|1[0-2])$/.test(wanted) ? wanted : todayIn(ctx.profile.timezone).slice(0, 7);
  const meetings = await fetchAll<Meeting>(() => db.from("meetings").select("*").eq("workspace_id", workspaceId).order("starts_at", { ascending: false }));
  const now = new Date().toISOString();
  const upcoming = meetings.filter((m) => m.ends_at >= now && m.status === "scheduled").reverse();
  const actions = view === "actions" ? unwrap<ActionItem[]>(await db.from("action_items").select("*").eq("workspace_id", workspaceId).order("status", { ascending: false }).order("due_date", { ascending: true, nullsFirst: false })) : [];
  return (
    <>
      <PageHeader title="Meetings & Calendar" description={`Times are shown in ${ctx.profile.timezone}.`} actions={<NewMeetingButton />} />
      <Tabs active={view} items={[["calendar", "Calendar"], ["agenda", "Agenda"], ["list", "All meetings"], ["actions", "Action items"]].map(([key, label]) => ({ key, label, href: `/w/${workspaceId}/meetings?view=${key}` }))} />
      {view === "agenda" ? <Agenda meetings={upcoming} />
        : view === "list" ? <MeetingTable meetings={meetings} />
        : view === "actions" ? <ActionItems items={actions} showMeeting titles={Object.fromEntries(meetings.map((m) => [m.id, m.title]))} />
        : <MeetingCalendar meetings={[...meetings].reverse()} month={month} />}
    </>
  );
}
