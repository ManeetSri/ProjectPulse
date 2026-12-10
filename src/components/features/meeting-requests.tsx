"use client";
import { Inbox, SquareArrowOutUpRight } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { meetingRequestTargets } from "@/lib/boards";
import { useStored } from "@/lib/client-store";
import { MEETING_PRIORITIES, MEETING_REQUEST_STATUSES, optionOf } from "@/lib/constants";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { durationLabel } from "@/lib/meetings";
import { canp, canReviewMeetingRequest, isWritable } from "@/lib/permissions";
import type { MeetingRequest } from "@/lib/types";
import { DataTable, type Column } from "../data-table";
import { RequestMeetingButton } from "../dialogs/meeting-request-dialog";
import { Modal, useFeedback } from "../feedback";
import { Kanban } from "../kanban";
import { useLive } from "../live";
import { ViewMenu } from "../view-menu";
import { Opening } from "../opening";
import { Toolbar } from "../toolbar";
import { Badge, Button, Card, Empty, Level, Notice, Row, rowLink, Status, textLink } from "../ui";
import { must, useRun } from "../use-run";
import { useLookups } from "../workspace-context";

const ZoomMeetingDialog = dynamic(() => import("../dialogs/zoom-meeting-dialog").then((m) => m.ZoomMeetingDialog), { loading: Opening });

const when = (date: string, time: string, zone: string) => `${fmtDate(date)}, ${time.slice(0, 5)} (${zone})`;

export function MeetingRequestList({ rows }: { rows: MeetingRequest[] }) {
  const { ws, nameOf, projectOf } = useLookups();
  const { run } = useRun();
  const { confirm } = useFeedback();
  const router = useRouter();
  const items = useLive("meeting_requests", rows);
  const [saved, choose] = useStored("pp-meeting-request-view");
  const view = saved === "table" ? "table" : "board";
  const [asked, setAsked] = useState<{ request: MeetingRequest; to: string } | null>(null);
  const href = (r: MeetingRequest) => `/w/${ws.workspace.id}/meeting-requests/${r.id}`;
  const name = (r: MeetingRequest) => <div className="min-w-0"><Link className={rowLink} href={href(r)}>{r.title}</Link><p className="text-xs text-faint">{projectOf(r.project_id)?.name ?? "Project"} · {nameOf(r.requested_by) ?? "Former member"}</p></div>;
  const columns: Column<MeetingRequest>[] = [
    { key: "title", header: "Request", sort: (r) => r.title.toLowerCase(), className: "w-full min-w-44", cell: name },
    { key: "when", header: "Preferred time", from: "md", sort: (r) => r.preferred_date, cell: (r) => <span className="whitespace-nowrap">{when(r.preferred_date, r.preferred_time, r.timezone)}</span> },
    { key: "priority", header: "Priority", from: "lg", cell: (r) => <Level options={MEETING_PRIORITIES} value={r.priority} /> },
    { key: "status", header: "Status", sort: (r) => r.status, cell: (r) => <Status options={MEETING_REQUEST_STATUSES} value={r.status} /> },
  ];
  const targets = (r: MeetingRequest) => meetingRequestTargets(r, {
    reviews: isWritable(ws) && canReviewMeetingRequest(ws, r.project_id),
    mine: isWritable(ws) && r.requested_by === ws.userId && canp(ws, r.project_id, "project.view"),
  });
  const simply = (request: MeetingRequest, action: "accept" | "withdraw", to: string, message: string) =>
    void run((db) => must(db.rpc("answer_meeting_request", { p_request: request.id, p_action: action })), message, { optimistic: { table: "meeting_requests", id: request.id, patch: { status: to } } });
  // Some answers need a time or a reason, so moving the card opens the same forms the request has.
  const move = async (request: MeetingRequest, to: string) => {
    if (to === "pending") simply(request, "accept", to, "Time accepted");
    else if (to === "withdrawn") { if (await confirm({ title: "Withdraw this request?", body: "The team will no longer arrange it.", confirmLabel: "Withdraw" })) simply(request, "withdraw", to, "Request withdrawn"); }
    else setAsked({ request, to });
  };
  const empty = <Empty icon={Inbox} title="No meeting requests" action={<RequestMeetingButton />} />;
  return (
    <>
      <Toolbar end={<ViewMenu value={view} options={[["board", "Board"], ["table", "Table"]]} onChange={choose} />}><span /></Toolbar>
      {view === "table" ? (
        <DataTable label="Meeting requests" rows={items} columns={columns} rowKey={(r) => r.id} href={href} empty={empty}
          card={(r) => <div className="space-y-1.5">{name(r)}<div className="flex flex-wrap items-center gap-2 text-xs text-faint"><Status options={MEETING_REQUEST_STATUSES} value={r.status} />{when(r.preferred_date, r.preferred_time, r.timezone)}</div></div>} />
      ) : (
        <>
          {rows.length === 0 && <div className="card mb-3">{empty}</div>}
          <Kanban id="meeting-request-board" label="Meeting requests by status" items={items} keyOf={(r) => r.id} columnOf={(r) => r.status} nameOf={(r) => r.title}
            columns={MEETING_REQUEST_STATUSES.filter((s) => s.value !== "withdrawn" || items.some((r) => r.status === "withdrawn") || items.some((r) => targets(r).includes("withdrawn"))).map((s) => ({ id: s.value, label: s.label, tone: s.tone }))}
            targets={targets} onMove={(r, to) => void move(r, to)}
            actions={(r) => [{ label: "Open request", icon: SquareArrowOutUpRight, onSelect: () => router.push(href(r)) }]}
            sort={(a, b) => a.preferred_date.localeCompare(b.preferred_date)}
            card={(r) => (
              <>
                <p className="truncate text-xs text-faint">{projectOf(r.project_id)?.name ?? "Project"}</p>
                <Link draggable={false} href={href(r)} className="mt-1 block text-sm leading-snug font-medium break-words hover:text-accent-text pointer-coarse:relative pointer-coarse:-mt-2 pointer-coarse:-mb-3 pointer-coarse:py-3">{r.title}</Link>
                <p className="mt-1.5 text-xs text-muted">{r.status === "alternative_proposed" && r.proposed_date ? `Proposed: ${when(r.proposed_date, r.proposed_time!, r.timezone)}` : when(r.preferred_date, r.preferred_time, r.timezone)}</p>
                <div className="mt-2 flex items-center gap-2 text-xs"><Level options={MEETING_PRIORITIES} value={r.priority} /><span className="ml-auto truncate text-faint">{nameOf(r.requested_by) ?? "Former member"}</span></div>
              </>
            )} />
        </>
      )}
      {asked?.to === "scheduled" && <ZoomMeetingDialog request={asked.request} onClose={() => setAsked(null)} />}
      {asked && asked.to !== "scheduled" && <Answer request={asked.request} action={asked.to === "rejected" ? "reject" : "propose"} onClose={() => setAsked(null)} />}
    </>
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
        <Card title="Agenda"><p className="text-sm break-words whitespace-pre-wrap">{r.agenda || "No agenda given."}</p></Card>
        {r.description && <Card title="Description"><p className="text-sm break-words whitespace-pre-wrap">{r.description}</p></Card>}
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
      {open === "schedule" && <ZoomMeetingDialog request={r} onClose={() => setOpen("")} />}
      {(open === "reject" || open === "propose") && <Answer request={r} action={open} onClose={() => setOpen("")} />}
    </div>
  );
}
