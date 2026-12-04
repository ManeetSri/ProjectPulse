"use client";
import { CalendarPlus, Inbox } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { MEETING_PRIORITIES, MEETING_REQUEST_STATUSES, optionOf } from "@/lib/constants";
import { addDays, fmtDate, fmtDateTime, safeZone, todayIn, zonedToUtc } from "@/lib/format";
import { DURATIONS, durationLabel } from "@/lib/meetings";
import { canp, canRequestMeeting, canReviewMeetingRequest, isWritable } from "@/lib/permissions";
import { meetingRequestSchema } from "@/lib/schemas";
import { timeZones } from "@/lib/timezones";
import type { MeetingRequest } from "@/lib/types";
import { DataTable, type Column } from "../data-table";
import { GoogleMeetingDialog } from "../dialogs/google-meeting-dialog";
import { Modal } from "../feedback";
import { Form } from "../form";
import { Badge, Button, Card, Empty, Level, Notice, Row, rowLink, Status, textLink } from "../ui";
import { must, useRun } from "../use-run";
import { canOpen, choices, DialogButton, useLookups } from "../workspace-context";

const when = (date: string, time: string, zone: string) => `${fmtDate(date)}, ${time.slice(0, 5)} (${zone})`;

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
          { name: "description", label: "Description", type: "textarea", rows: 2, help: "A manager decides whether to schedule it. Nothing goes to Google until then." },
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

export function RequestMeetingButton({ projectId, small }: { projectId?: string; small?: boolean }) {
  const { ws } = useLookups();
  if (!canRequestMeeting(ws, projectId)) return null;
  return <DialogButton variant="primary" small={small} label={<><CalendarPlus size={15} />Request meeting</>} dialog={(close) => <MeetingRequestDialog projectId={projectId} onClose={close} />} />;
}

export function MeetingRequestList({ rows }: { rows: MeetingRequest[] }) {
  const { ws, nameOf, projectOf } = useLookups();
  const href = (r: MeetingRequest) => `/w/${ws.workspace.id}/meeting-requests/${r.id}`;
  const name = (r: MeetingRequest) => <div className="min-w-0"><Link className={rowLink} href={href(r)}>{r.title}</Link><p className="text-[11px] text-faint">{projectOf(r.project_id)?.name ?? "Project"} · {nameOf(r.requested_by) ?? "Former member"}</p></div>;
  const columns: Column<MeetingRequest>[] = [
    { key: "title", header: "Request", sort: (r) => r.title.toLowerCase(), className: "w-full min-w-44", cell: name },
    { key: "when", header: "Preferred time", from: "md", sort: (r) => r.preferred_date, cell: (r) => <span className="whitespace-nowrap">{when(r.preferred_date, r.preferred_time, r.timezone)}</span> },
    { key: "priority", header: "Priority", from: "lg", cell: (r) => <Level options={MEETING_PRIORITIES} value={r.priority} /> },
    { key: "status", header: "Status", sort: (r) => r.status, cell: (r) => <Status options={MEETING_REQUEST_STATUSES} value={r.status} /> },
  ];
  return (
    <DataTable label="Meeting requests" rows={rows} columns={columns} rowKey={(r) => r.id} href={href}
      card={(r) => <div className="space-y-1.5">{name(r)}<div className="flex flex-wrap items-center gap-2 text-[11px] text-faint"><Status options={MEETING_REQUEST_STATUSES} value={r.status} />{when(r.preferred_date, r.preferred_time, r.timezone)}</div></div>}
      empty={<Empty icon={Inbox} title="No meeting requests" action={<RequestMeetingButton />} />} />
  );
}

function Answer({ request, action, onClose }: { request: MeetingRequest; action: "reject" | "propose"; onClose: () => void }) {
  const { run, busy } = useRun();
  const [note, setNote] = useState("");
  const [date, setDate] = useState(request.preferred_date);
  const [time, setTime] = useState(request.preferred_time.slice(0, 5));
  const reject = action === "reject";
  return (
    <Modal title={reject ? "Decline this request" : "Propose another time"} onClose={onClose}>
      {!reject && <div className="mb-3 grid grid-cols-2 gap-3"><label className="text-xs font-medium">Date<input type="date" className="control mt-1" value={date} onChange={(e) => setDate(e.target.value)} /></label><label className="text-xs font-medium">Time ({request.timezone})<input type="time" className="control mt-1" value={time} onChange={(e) => setTime(e.target.value)} /></label></div>}
      <label className="block text-xs font-medium">{reject ? "Reason" : "Message (optional)"}<textarea data-autofocus className="control mt-1" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <div className="mt-4 flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button>
        <Button variant={reject ? "danger" : "primary"} disabled={busy || (reject && !note.trim()) || (!reject && (!date || !time))}
          onClick={async () => { if (await run((db) => must(db.rpc("answer_meeting_request", { p_request: request.id, p_action: action, p_note: note, p_date: reject ? null : date, p_time: reject ? null : time })), reject ? "Request declined" : "Time proposed")) onClose(); }}>
          {reject ? "Decline" : "Send proposal"}</Button></div>
    </Modal>
  );
}

export function MeetingRequestDetail({ request: r }: { request: MeetingRequest }) {
  const { ws, nameOf, projectOf } = useLookups();
  const { run, busy } = useRun();
  const [open, setOpen] = useState<"schedule" | "reject" | "propose" | "">("");
  const base = `/w/${ws.workspace.id}`;
  const waiting = r.status === "pending" || r.status === "alternative_proposed";
  const reviews = isWritable(ws) && canReviewMeetingRequest(ws, r.project_id);
  const mine = isWritable(ws) && r.requested_by === ws.userId && canp(ws, r.project_id, "project.view");
  const answer = (action: string, message: string) => run((db) => must(db.rpc("answer_meeting_request", { p_request: r.id, p_action: action })), message);
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
      <div className="order-last min-w-0 space-y-4 xl:order-none xl:col-span-2">
        {r.status === "alternative_proposed" && r.proposed_date && <Notice tone="warning">Proposed instead: <strong>{when(r.proposed_date, r.proposed_time!, r.timezone)}</strong>{r.response && `. ${r.response}`}</Notice>}
        {r.status === "rejected" && <Notice tone="danger">Declined{r.response && `: ${r.response}`}</Notice>}
        {r.status === "scheduled" && <Notice tone="success">Scheduled.{r.meeting_id && <> <Link className={textLink} href={`${base}/meetings/${r.meeting_id}`}>Open the meeting</Link>.</>}</Notice>}
        <Card title="Agenda"><p className="text-[13px] break-words whitespace-pre-wrap">{r.agenda || "No agenda given."}</p></Card>
        {r.description && <Card title="Description"><p className="text-[13px] break-words whitespace-pre-wrap">{r.description}</p></Card>}
      </div>
      <div className="min-w-0 space-y-4">
        <Card title="Details"><dl>
          <Row label="Status"><Status options={MEETING_REQUEST_STATUSES} value={r.status} /></Row>
          <Row label="Priority"><Badge>{optionOf(MEETING_PRIORITIES, r.priority).label}</Badge></Row>
          <Row label="Project">{projectOf(r.project_id)?.name ?? "—"}</Row>
          <Row label="Preferred">{when(r.preferred_date, r.preferred_time, r.timezone)}</Row>
          <Row label="Duration">{durationLabel(r.duration_minutes)}</Row>
          <Row label="Asked by">{nameOf(r.requested_by) ?? "Former member"}</Row>
          <Row label="Suggested">{r.suggested_ids.map((id) => nameOf(id)).filter(Boolean).join(", ") || "—"}</Row>
          <Row label="Sent">{fmtDateTime(r.created_at, ws.profile.timezone)}</Row>
        </dl></Card>
        {waiting && (reviews || mine) && (
          <Card title={reviews ? "Review" : "Your request"}>
            <div className="flex flex-wrap gap-2">
              {reviews && <><Button variant="primary" onClick={() => setOpen("schedule")}>Approve and schedule</Button><Button onClick={() => setOpen("propose")}>Propose another time</Button><Button variant="danger" onClick={() => setOpen("reject")}>Decline</Button></>}
              {mine && r.status === "alternative_proposed" && <Button variant="primary" disabled={busy} onClick={() => void answer("accept", "Time accepted")}>Accept the proposed time</Button>}
              {mine && <Button disabled={busy} onClick={() => void answer("withdraw", "Request withdrawn")}>Withdraw</Button>}
            </div>
          </Card>
        )}
      </div>
      {open === "schedule" && <GoogleMeetingDialog request={r} onClose={() => setOpen("")} />}
      {(open === "reject" || open === "propose") && <Answer request={r} action={open} onClose={() => setOpen("")} />}
    </div>
  );
}
