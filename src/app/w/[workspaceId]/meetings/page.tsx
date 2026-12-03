import { redirect } from "next/navigation";
import { NewMeetingButton } from "@/components/dialogs/meeting-dialog";
import { ActionItems, MeetingTable } from "@/components/features/meetings";
import { PageHeader, Tabs } from "@/components/ui";
import { getWorkspace, unwrap } from "@/lib/data";
import { loadMeetings } from "@/lib/meeting-data";
import { createClient } from "@/lib/supabase/server";
import type { ActionItem } from "@/lib/types";

export const metadata = { title: "Meetings" };

export default async function Meetings({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ view?: string; month?: string }> }) {
  const { workspaceId } = await params;
  const { view = "upcoming", month } = await searchParams;
  // Older calendar links keep working.
  if (view === "calendar") redirect(`/w/${workspaceId}/calendar${month ? `?date=${month}-01` : ""}`);
  if (view === "agenda") redirect(`/w/${workspaceId}/calendar?view=agenda`);
  const ctx = await getWorkspace(workspaceId);
  const { meetings, attendance } = await loadMeetings(workspaceId);
  const now = new Date().toISOString();
  const upcoming = meetings.filter((m) => m.ends_at >= now && m.status === "scheduled");
  const past = meetings.filter((m) => m.ends_at < now || m.status !== "scheduled");
  const db = await createClient();
  const actions = unwrap<ActionItem[]>(await db.from("action_items").select("*").eq("workspace_id", workspaceId).order("status", { ascending: false }).order("due_date", { ascending: true, nullsFirst: false }));
  const active = ["upcoming", "past", "list", "actions"].includes(view) ? view : "upcoming";
  return (
    <>
      <PageHeader title="Meetings" description={`Times are shown in ${ctx.profile.timezone}.`} actions={<NewMeetingButton />} />
      <Tabs active={active} items={([["upcoming", "Upcoming", upcoming.length], ["past", "Past", past.length], ["list", "All", meetings.length], ["actions", "Action items", actions.filter((a) => a.status === "open").length]] as const)
        .map(([key, label, count]) => ({ key, label, count, href: `/w/${workspaceId}/meetings?view=${key}` }))} />
      {active === "actions" ? <ActionItems items={actions} showMeeting titles={Object.fromEntries(meetings.map((m) => [m.id, m.title]))} />
        : <MeetingTable key={active} meetings={active === "upcoming" ? upcoming : active === "past" ? past : meetings} attendance={attendance} newestFirst={active !== "upcoming"} />}
    </>
  );
}
