"use client";
import { useRouter } from "next/navigation";
import { MEETING_PRIORITIES } from "@/lib/constants";
import { addDays, safeZone, todayIn, zonedToUtc } from "@/lib/format";
import { DURATIONS, durationLabel } from "@/lib/meetings";
import { canRequestMeeting } from "@/lib/permissions";
import { meetingRequestSchema } from "@/lib/schemas";
import { timeZones } from "@/lib/timezones";
import { Modal } from "../feedback";
import { Form } from "../form";
import { must, useRun } from "../use-run";
import { canOpen, choices, useLookups } from "../workspace-context";

export function MeetingRequestDialog({ projectId, onClose }: { projectId?: string; onClose: () => void }) {
  const { ws } = useLookups();
  const { run } = useRun();
  const router = useRouter();
  const projects = ws.projects.filter((p) => canRequestMeeting(ws, p.id));
  const zone = safeZone(ws.profile.timezone);
  return (
    <Modal title="Request a meeting" onClose={onClose} wide>
      <Form schema={meetingRequestSchema} submitLabel="Send request" onCancel={onClose}
        defaults={{ project_id: projectId ?? projects[0]?.id ?? "", title: "", agenda: "", description: "", date: addDays(todayIn(zone), 1), start_time: "10:00", timezone: zone, duration_minutes: "30", priority: "normal", suggested: [] as string[] }}
        fields={[
          { name: "title", label: "Title", required: true },
          { name: "project_id", label: "Project", type: "select", half: true, required: true, options: projects.map((p) => ({ value: p.id, label: p.name })) },
          { name: "priority", label: "Priority", type: "select", half: true, options: MEETING_PRIORITIES },
          { name: "date", label: "Preferred date", type: "date", half: true, required: true },
          { name: "start_time", label: "Preferred time", type: "time", half: true, required: true },
          { name: "duration_minutes", label: "Duration", type: "select", half: true, options: DURATIONS.map((d) => ({ value: String(d), label: durationLabel(d) })) },
          { name: "timezone", label: "Time zone", type: "select", half: true, options: timeZones() },
          { name: "suggested", label: "Suggested attendees", type: "checklist", options: (v) => { const p = ws.projects.find((x) => x.id === v.project_id); return choices(ws.members.filter((m) => m.user_id !== ws.userId && (!p || canOpen(p, m)))); } },
          { name: "agenda", label: "Agenda", type: "textarea" },
          { name: "description", label: "Description", type: "textarea", rows: 2, help: "A manager decides whether to schedule it. Nothing goes to Zoom until then." },
        ]}
        onSubmit={async (v) => {
          if (zonedToUtc(v.date, v.start_time, v.timezone) <= new Date().toISOString()) { await run(async () => { throw new Error("Choose a time in the future"); }); return false; }
          let id = "";
          const ok = await run(async (db) => {
            id = await must<string>(db.rpc("request_meeting", { p_project: v.project_id, p_suggested: v.suggested, p_data: { title: v.title, agenda: v.agenda, description: v.description, date: v.date, start_time: v.start_time, timezone: v.timezone, duration_minutes: Number(v.duration_minutes), priority: v.priority } }));
          }, "Meeting requested", { sound: "success" });
          if (!ok) return false;
          onClose();
          router.push(`/w/${ws.workspace.id}/meeting-requests/${id}`);
        }} />
    </Modal>
  );
}
