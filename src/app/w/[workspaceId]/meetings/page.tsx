import { NewMeetingButton } from "@/components/dialogs/meeting-dialog";
import { MeetingRequestList } from "@/components/features/meeting-requests-tab";
import { ActionItems, Calendar, MeetingTable } from "@/components/features/meetings";
import { PageHeader, Tabs } from "@/components/ui";
import { unwrap, withWorkspace } from "@/lib/data";
import { dateKey, todayIn } from "@/lib/format";
import { loadMeetings } from "@/lib/meeting-data";
import { can, canAny } from "@/lib/permissions";
import { calendarChoice, type Query } from "@/lib/routes";
import { createClient } from "@/lib/supabase/server";
import type { ActionItem, MeetingRequest } from "@/lib/types";

export const metadata = { title: "Meetings" };

export default async function Meetings({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<Query> }) {
  const { workspaceId } = await params;
  const query = await searchParams;
  // "agenda" is the older name for one way of looking at the calendar.
  const view = query.view === "agenda" ? "calendar" : typeof query.view === "string" ? query.view : "upcoming";
  const [ctx, [{ meetings, attendance }, actions, requests]] = await withWorkspace(workspaceId, async () => {
    const db = await createClient();
    return Promise.all([
      loadMeetings(workspaceId),
      db.from("action_items").select("*").eq("workspace_id", workspaceId).order("status", { ascending: false }).order("due_date", { ascending: true, nullsFirst: false }).then((r) => unwrap<ActionItem[]>(r)),
      // Before the database update there are none.
      db.from("meeting_requests").select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(200).then((r) => (r.data ?? []) as MeetingRequest[]),
    ]);
  });
  const now = new Date().toISOString();
  const zone = ctx.profile.timezone;
  const today = todayIn(zone);
  const going = meetings.filter((m) => m.status === "scheduled");
  const upcoming = going.filter((m) => m.ends_at >= now);
  const lists = {
    today: meetings.filter((m) => m.status !== "cancelled" && dateKey(m.starts_at, zone) === today),
    upcoming,
    past: meetings.filter((m) => m.status !== "cancelled" && (m.ends_at < now || m.status === "completed")),
    // One row per series: its next occurrence.
    recurring: upcoming.filter((m, i) => m.series_id && upcoming.findIndex((x) => x.series_id === m.series_id) === i),
    cancelled: meetings.filter((m) => m.status === "cancelled"),
    list: meetings,
  };
  const asks = requests.length > 0 || can(ctx, "meeting.request") || canAny(ctx, "meeting.manage");
  const waiting = requests.filter((r) => r.status === "pending" || r.status === "alternative_proposed").length;
  const tabs = ([["upcoming", "Upcoming", lists.upcoming.length], ["calendar", "Calendar", undefined], ["today", "Today", lists.today.length], ["past", "Past", lists.past.length],
    ...(asks ? [["requests", "Requests", waiting] as const] : []), ["recurring", "Recurring", lists.recurring.length], ["cancelled", "Cancelled", lists.cancelled.length],
    ["list", "All", meetings.length], ["actions", "Follow-ups", actions.filter((a) => a.status === "open").length]] as const);
  const active = tabs.some(([key]) => key === view) ? view : "upcoming";
  const { mode, date } = calendarChoice(query, today);
  return (
    <>
      <PageHeader title="Meetings" description={`Times are shown in ${zone}.`} actions={<NewMeetingButton />} />
      <Tabs active={active} items={tabs.map(([key, label, count]) => ({ key, label, count, href: `/w/${workspaceId}/meetings?view=${key}` }))} />
      {active === "calendar" ? <Calendar meetings={meetings} attendance={attendance} view={mode} date={date} />
        : active === "actions" ? <ActionItems items={actions} showMeeting titles={Object.fromEntries(meetings.map((m) => [m.id, m.title]))} />
        : active === "requests" ? <MeetingRequestList rows={requests} />
        : <MeetingTable key={active} show={active === "upcoming" ? "upcoming" : "all"} meetings={lists[active as keyof typeof lists]} attendance={attendance} newestFirst={["past", "cancelled", "list"].includes(active)} />}
    </>
  );
}
