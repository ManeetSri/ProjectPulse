import { NewMeetingButton } from "@/components/dialogs/meeting-dialog";
import { Calendar, type CalendarView } from "@/components/features/meetings";
import { PageHeader } from "@/components/ui";
import { getWorkspace } from "@/lib/data";
import { todayIn } from "@/lib/format";
import { loadMeetings } from "@/lib/meeting-data";

export const metadata = { title: "Calendar" };

const VIEWS: CalendarView[] = ["month", "week", "day", "agenda"];

export default async function CalendarPage({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ view?: string; date?: string }> }) {
  const { workspaceId } = await params;
  const query = await searchParams;
  const ctx = await getWorkspace(workspaceId);
  const view = VIEWS.find((v) => v === query.view) ?? "month";
  const date = query.date && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(query.date) && !Number.isNaN(Date.parse(query.date)) ? query.date : todayIn(ctx.profile.timezone);
  const { meetings, attendance } = await loadMeetings(workspaceId);
  return (
    <>
      <PageHeader title="Calendar" description={`Meetings, shown in ${ctx.profile.timezone}.`} actions={<NewMeetingButton />} />
      <Calendar meetings={meetings} attendance={attendance} view={view} date={date} />
    </>
  );
}
