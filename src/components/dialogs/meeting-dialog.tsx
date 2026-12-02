"use client";
import { CalendarPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { MEETING_STATUSES, MEETING_TYPES } from "@/lib/constants";
import { addDays, dateKey, fmtTime, safeZone, todayIn, zonedToUtc } from "@/lib/format";
import { canManageProject, canScheduleMeeting, isAdmin, managedProjects } from "@/lib/permissions";
import { meetingSchema, nullable } from "@/lib/schemas";
import type { Meeting } from "@/lib/types";
import { Modal } from "../feedback";
import { Form, type Field } from "../form";
import { must, useRun } from "../use-run";
import { choices, DialogButton, useLookups } from "../workspace-context";

export const timeZones = () => {
  const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return ["UTC", "Asia/Kolkata", ...all.filter((z) => z !== "UTC" && z !== "Asia/Kolkata")].map((z) => ({ value: z, label: z }));
};

export function MeetingDialog({ meeting, participantIds, projectId, onClose }: { meeting?: Meeting; participantIds?: string[]; projectId?: string; onClose: () => void }) {
  const { ws } = useLookups();
  const { run } = useRun();
  const router = useRouter();
  const zone = safeZone(meeting?.timezone ?? ws.profile.timezone);
  const projects = isAdmin(ws) ? ws.projects : managedProjects(ws);
  const editableProjects = meeting?.project_id && !projects.some((p) => p.id === meeting.project_id)
    ? [...projects, ...ws.projects.filter((p) => p.id === meeting.project_id)] : projects;

  const fields: Field[] = [
    { name: "title", label: "Title" },
    { name: "meeting_type", label: "Meeting type", type: "select", half: true, options: MEETING_TYPES },
    { name: "project_id", label: "Project", type: "select", half: true, options: [{ value: "", label: "Whole workspace" }, ...editableProjects.map((p) => ({ value: p.id, label: p.name }))] },
    { name: "date", label: "Date", type: "date", half: true },
    { name: "timezone", label: "Time zone", type: "select", half: true, options: timeZones() },
    { name: "start_time", label: "Start time", type: "time", half: true },
    { name: "end_time", label: "End time", type: "time", half: true },
    {
      name: "participants", label: "Participants (you are always included)", type: "checklist",
      options: (v) => {
        const project = ws.projects.find((p) => p.id === v.project_id);
        return choices(ws.members.filter((m) => m.user_id !== (meeting?.organizer_id ?? ws.userId) && (!project || m.role === "admin" || project.member_ids.includes(m.user_id))));
      },
    },
    { name: "meeting_url", label: "Meeting link", type: "url", placeholder: "https://meet.google.com/… (Google Meet, Zoom or Teams)", help: "Paste a link you created in your meeting tool." },
    { name: "agenda", label: "Agenda", type: "textarea" },
    { name: "description", label: "Description", type: "textarea", rows: 2 },
    { name: "status", label: "Status", type: "select", options: MEETING_STATUSES, hidden: !meeting },
  ];

  const initial = {
    title: meeting?.title ?? "", meeting_type: meeting?.meeting_type ?? "general",
    project_id: meeting?.project_id ?? projectId ?? (isAdmin(ws) ? "" : projects[0]?.id ?? ""),
    description: meeting?.description ?? "",
    date: meeting ? dateKey(meeting.starts_at, zone) : addDays(todayIn(zone), 1),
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
            ws.members.some((m) => m.user_id === id && (!project || m.role === "admin" || project.member_ids.includes(id))));
          const ok = await run(async (db) => {
            const id = await must<string>(db.rpc("save_meeting", {
              p_meeting: meeting?.id ?? null, p_workspace: ws.workspace.id, p_participants: participants,
              p_data: {
                title: v.title, meeting_type: v.meeting_type, project_id: nullable(v.project_id), description: v.description,
                starts_at: zonedToUtc(v.date, v.start_time, v.timezone), ends_at: zonedToUtc(v.date, v.end_time, v.timezone),
                timezone: v.timezone, meeting_url: v.meeting_url, agenda: v.agenda, status: v.status,
              },
            }));
            if (!meeting) router.push(`/w/${ws.workspace.id}/meetings/${id}`);
          }, meeting ? "Meeting updated" : "Meeting scheduled");
          if (ok) onClose();
        }} />
    </Modal>
  );
}

export function NewMeetingButton({ projectId, label = "Schedule meeting", small }: { projectId?: string; label?: string; small?: boolean }) {
  const { ws } = useLookups();
  if (!canScheduleMeeting(ws) || (projectId && !canManageProject(ws, projectId))) return null;
  return <DialogButton variant="primary" small={small} label={<><CalendarPlus size={15} />{label}</>} dialog={(close) => <MeetingDialog projectId={projectId} onClose={close} />} />;
}
