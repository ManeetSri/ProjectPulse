"use client";
import { CalendarPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { MEETING_STATUSES, MEETING_TYPES } from "@/lib/constants";
import { addDays, dateKey, fmtTime, safeZone, todayIn, zonedToUtc } from "@/lib/format";
import { can, canp, canScheduleMeeting } from "@/lib/permissions";
import { meetingSchema, nullable } from "@/lib/schemas";
import { timeZones } from "@/lib/timezones";
import type { Meeting } from "@/lib/types";
import { RequestMeetingButton } from "../features/meeting-requests";
import { Modal } from "../feedback";
import { Form, type Field } from "../form";
import { GoogleMeetingDialog } from "./google-meeting-dialog";
import { useMeetingInvites } from "../meeting-invites";
import { must, useRun } from "../use-run";
import { canOpen, choices, DialogButton, useLookups } from "../workspace-context";

/** New meetings, and Google ones, go through Google Meet. Older meetings keep the form they were made with. */
export function MeetingDialog({ meeting, participantIds, projectId, date, onClose }: { meeting?: Meeting; participantIds?: string[]; projectId?: string; date?: string; onClose: () => void }) {
  if (meeting && meeting.provider !== "google_meet") return <PastedLinkDialog meeting={meeting} participantIds={participantIds} onClose={onClose} />;
  return <GoogleMeetingDialog meeting={meeting} projectId={projectId} date={date} onClose={onClose} />;
}

function PastedLinkDialog({ meeting, participantIds, projectId, date, onClose }: { meeting: Meeting; participantIds?: string[]; projectId?: string; date?: string; onClose: () => void }) {
  const { ws } = useLookups();
  const { run } = useRun();
  const invite = useMeetingInvites();
  const router = useRouter();
  const zone = safeZone(meeting?.timezone ?? ws.profile.timezone);
  const projects = ws.projects.filter((p) => canp(ws, p.id, "meeting.create"));
  const wide = can(ws, "meeting.create");
  const editableProjects = meeting?.project_id && !projects.some((p) => p.id === meeting.project_id)
    ? [...projects, ...ws.projects.filter((p) => p.id === meeting.project_id)] : projects;

  const fields: Field[] = [
    { name: "title", label: "Title", required: true },
    { name: "meeting_type", label: "Meeting type", type: "select", half: true, options: MEETING_TYPES },
    { name: "project_id", label: "Project", type: "select", half: true, options: [...(wide || meeting ? [{ value: "", label: "Whole workspace" }] : []), ...editableProjects.map((p) => ({ value: p.id, label: p.name }))] },
    { name: "date", label: "Date", section: "When", type: "date", half: true, required: true },
    { name: "timezone", label: "Time zone", type: "select", half: true, options: timeZones() },
    { name: "start_time", label: "Start time", type: "time", half: true, required: true },
    { name: "end_time", label: "End time", type: "time", half: true, required: true },
    {
      name: "participants", label: "Participants (you are always included)", section: "People and details", type: "checklist",
      options: (v) => {
        const project = ws.projects.find((p) => p.id === v.project_id);
        return choices(ws.members.filter((m) => m.user_id !== (meeting?.organizer_id ?? ws.userId) && (!project || canOpen(project, m))));
      },
    },
    { name: "meeting_url", label: "Meeting link", type: "url", placeholder: "https://meet.google.com/… (Google Meet, Zoom or Teams)", help: "Paste a link you created in your meeting tool." },
    { name: "agenda", label: "Agenda", type: "textarea" },
    { name: "description", label: "Description", type: "textarea", rows: 2 },
    { name: "status", label: "Status", type: "select", options: MEETING_STATUSES, hidden: !meeting },
  ];

  const initial = {
    title: meeting?.title ?? "", meeting_type: meeting?.meeting_type ?? "general",
    project_id: meeting?.project_id ?? projectId ?? (can(ws, "project.access_all") ? "" : projects[0]?.id ?? ""),
    description: meeting?.description ?? "",
    date: meeting ? dateKey(meeting.starts_at, zone) : date ?? addDays(todayIn(zone), 1),
    start_time: meeting ? fmtTime(meeting.starts_at, zone) : "10:00",
    end_time: meeting ? fmtTime(meeting.ends_at, zone) : "10:30",
    timezone: zone, meeting_url: meeting?.meeting_url ?? "", agenda: meeting?.agenda ?? "",
    participants: (participantIds ?? []).filter((id) => id !== (meeting?.organizer_id ?? ws.userId)),
    status: meeting?.status ?? "scheduled",
  };

  return (
    <Modal title={meeting ? "Edit meeting" : "Schedule meeting"} onClose={onClose} wide>
      <Form fields={fields} schema={meetingSchema} defaults={initial} submitLabel={meeting ? "Save changes" : "Schedule"} onCancel={onClose}
        onSubmit={async (v) => {
          const project = ws.projects.find((p) => p.id === v.project_id);
          // Drop people who were ticked before the project changed and cannot access it.
          const participants = (v.participants as string[]).filter((id) =>
            ws.members.some((m) => m.user_id === id && (!project || canOpen(project, m))));
          const data = {
            title: v.title, meeting_type: v.meeting_type, project_id: nullable(v.project_id), description: v.description,
            starts_at: zonedToUtc(v.date, v.start_time, v.timezone), ends_at: zonedToUtc(v.date, v.end_time, v.timezone),
            timezone: v.timezone, meeting_url: v.meeting_url, agenda: v.agenda, status: v.status,
          };
          let saved = "";
          const ok = await run(async (db, apply) => {
            const id = await must<string>(db.rpc("save_meeting", { p_meeting: meeting?.id ?? null, p_workspace: ws.workspace.id, p_participants: participants, p_data: data }));
            saved = id;
            const organizer = meeting?.organizer_id ?? ws.userId;
            apply([
              meeting ? { table: "meetings", id, patch: data } : { table: "meetings", id, insert: { ...data, id, workspace_id: ws.workspace.id, organizer_id: organizer, status: "scheduled" } },
              ...[organizer, ...participants].map((user_id) => ({ table: "attendance", id: `${id}:${user_id}`, insert: { meeting_id: id, user_id, response: user_id === organizer ? "accepted" : "pending" } })),
            ]);
            if (!meeting) router.push(`/w/${ws.workspace.id}/meetings/${id}`);
          }, meeting ? "Meeting updated" : "Meeting scheduled", { sound: "success" });
          if (!ok) return;
          onClose();
          // The meeting is saved either way; the invitations report their own outcome.
          void invite(saved, data.status === "cancelled" ? "cancel" : meeting ? "update" : "new");
        }} />
    </Modal>
  );
}

/** Scheduling where the viewer may; asking where they may only ask. */
export function NewMeetingButton({ projectId, date, label = "Schedule meeting", small }: { projectId?: string; date?: string; label?: string; small?: boolean }) {
  const { ws } = useLookups();
  if (!canScheduleMeeting(ws, projectId)) return <RequestMeetingButton projectId={projectId} small={small} />;
  return <DialogButton variant="primary" small={small} label={<><CalendarPlus size={15} />{label}</>} dialog={(close) => <MeetingDialog projectId={projectId} date={date} onClose={close} />} />;
}
