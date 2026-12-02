"use client";
import clsx from "clsx";
import { ChevronLeft, ChevronRight, ExternalLink, Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { MEETING_STATUSES, MEETING_TYPES } from "@/lib/constants";
import { addDays, dateKey, fmtDate, fmtDateTime, fmtTime, todayIn } from "@/lib/format";
import { canScheduleMeeting, isAdmin, isClient, isTeam, isWritable, canManageProject } from "@/lib/permissions";
import { actionSchema, noteSchema, nullable } from "@/lib/schemas";
import { weekOf } from "@/lib/metrics";
import type { ActionItem, Meeting, MeetingNote, Participant } from "@/lib/types";
import { MeetingDialog } from "../dialogs/meeting-dialog";
import { Modal, useFeedback } from "../feedback";
import { Form } from "../form";
import { Badge, Button, buttonClass, Card, Empty, Notice, PageHeader, Person, Status } from "../ui";
import { must, mustAffect, useRun } from "../use-run";
import { choices, DialogButton, useLookups } from "../workspace-context";
import { Row } from "./task-view";

export function MeetingCalendar({ meetings, month }: { meetings: Meeting[]; month: string }) {
  const { ws } = useLookups();
  const zone = ws.profile.timezone;
  const today = todayIn(zone);
  const first = `${month}-01`;
  const days = useMemo(() => {
    const start = weekOf(first);
    const next = addDays(first, 31).slice(0, 7);
    const out: string[] = [];
    for (let d = start; out.length < 42 && (d < `${next}-01` || out.length % 7 !== 0); d = addDays(d, 1)) out.push(d);
    return out;
  }, [first]);
  const byDay = new Map<string, Meeting[]>();
  for (const m of meetings) {
    const k = dateKey(m.starts_at, zone);
    byDay.set(k, [...(byDay.get(k) ?? []), m]);
  }
  const title = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${first}T00:00:00Z`));
  const href = (offset: number) => `/w/${ws.workspace.id}/meetings?view=calendar&month=${addDays(first, offset).slice(0, 7)}`;
  const chip = (m: Meeting) => (
    <Link key={m.id} href={`/w/${ws.workspace.id}/meetings/${m.id}`} title={m.title}
      className={clsx("block truncate rounded bg-accent-soft px-1.5 py-0.5 text-xs text-accent-text hover:underline", m.status === "cancelled" && "line-through opacity-60")}>
      {fmtTime(m.starts_at, zone)} {m.title}
    </Link>
  );
  const inMonth = days.filter((d) => d.startsWith(month) && byDay.has(d));
  return (
    <Card flush title={title} actions={
      <div className="flex gap-1">
        <Link className={buttonClass("secondary", true)} href={href(-1)} aria-label="Previous month"><ChevronLeft size={14} /></Link>
        <Link className={buttonClass("secondary", true)} href={`/w/${ws.workspace.id}/meetings?view=calendar`}>Today</Link>
        <Link className={buttonClass("secondary", true)} href={href(32)} aria-label="Next month"><ChevronRight size={14} /></Link>
      </div>
    }>
      <div className="hidden grid-cols-7 sm:grid">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="border-b border-line px-2 py-1.5 text-xs font-semibold text-muted">{d}</div>)}
        {days.map((d) => (
          <div key={d} className={clsx("min-h-24 min-w-0 space-y-1 border-r border-b border-line p-1.5 [&:nth-child(7n)]:border-r-0", !d.startsWith(month) && "bg-surface-2/60")}>
            <p className={clsx("text-xs", d === today ? "inline-flex size-5 items-center justify-center rounded-full bg-accent font-semibold text-white" : "text-muted")}>{Number(d.slice(8))}</p>
            {byDay.get(d)?.map(chip)}
          </div>
        ))}
      </div>
      {/* Phones get the same month as a day list. */}
      <div className="sm:hidden">
        {inMonth.length === 0 && <Empty title="No meetings this month" />}
        {inMonth.map((d) => <div key={d} className="border-b border-line px-4 py-2 last:border-0"><p className="mb-1 text-xs font-semibold text-muted">{fmtDate(d)}</p><div className="space-y-1">{byDay.get(d)!.map(chip)}</div></div>)}
      </div>
    </Card>
  );
}

export function Agenda({ meetings }: { meetings: Meeting[] }) {
  const { ws, projectOf } = useLookups();
  const zone = ws.profile.timezone;
  const groups = new Map<string, Meeting[]>();
  for (const m of meetings) groups.set(dateKey(m.starts_at, zone), [...(groups.get(dateKey(m.starts_at, zone)) ?? []), m]);
  if (!meetings.length) return <Card><Empty title="Nothing on the agenda" hint="No upcoming meetings." /></Card>;
  return (
    <div className="space-y-3">
      {[...groups].map(([day, list]) => (
        <Card key={day} title={day === todayIn(zone) ? `Today · ${fmtDate(day)}` : fmtDate(day)} flush>
          <ul className="divide-y divide-line">
            {list.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span className="w-24 text-sm tabular-nums text-muted">{fmtTime(m.starts_at, zone)}–{fmtTime(m.ends_at, zone)}</span>
                <div className="min-w-40 flex-1"><Link href={`/w/${ws.workspace.id}/meetings/${m.id}`} className="text-sm font-semibold hover:underline">{m.title}</Link><p className="text-xs text-muted">{projectOf(m.project_id)?.name ?? "Workspace"}</p></div>
                <Status options={MEETING_TYPES} value={m.meeting_type} />
                {m.meeting_url && <a href={m.meeting_url} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", true)}>Join<ExternalLink size={12} /></a>}
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}

export function MeetingTable({ meetings }: { meetings: Meeting[] }) {
  const { ws, projectOf, nameOf } = useLookups();
  const [type, setType] = useState(""), [status, setStatus] = useState(""), [project, setProject] = useState("");
  const rows = meetings.filter((m) => (!type || m.meeting_type === type) && (!status || m.status === status) && (!project || m.project_id === project));
  const select = (label: string, value: string, set: (v: string) => void, options: { value: string; label: string }[]) => (
    <select aria-label={label} className="control !w-auto" value={value} onChange={(e) => set(e.target.value)}><option value="">{label}: all</option>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
  );
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        {select("Project", project, setProject, ws.projects.map((p) => ({ value: p.id, label: p.name })))}
        {select("Type", type, setType, MEETING_TYPES)}
        {select("Status", status, setStatus, MEETING_STATUSES)}
      </div>
      {rows.length === 0 ? <Card><Empty title="No meetings match" /></Card> : (
        <div className="card overflow-x-auto">
          <table className="table">
            <thead><tr><th>Title</th><th>When</th><th>Type</th><th>Project</th><th>Organizer</th><th>Status</th></tr></thead>
            <tbody>{rows.map((m) => (
              <tr key={m.id}>
                <td className="min-w-48"><Link className="font-medium hover:underline" href={`/w/${ws.workspace.id}/meetings/${m.id}`}>{m.title}</Link></td>
                <td className="whitespace-nowrap">{fmtDateTime(m.starts_at, ws.profile.timezone)}</td>
                <td><Status options={MEETING_TYPES} value={m.meeting_type} /></td>
                <td className="whitespace-nowrap">{projectOf(m.project_id)?.name ?? "Workspace"}</td>
                <td className="whitespace-nowrap">{nameOf(m.organizer_id)}</td>
                <td><Status options={MEETING_STATUSES} value={m.status} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </>
  );
}

export function ActionItems({ items, canAdd, canEditAll, meetingId, meetingProject = null, showMeeting, titles }: {
  items: ActionItem[]; canAdd?: boolean; canEditAll?: boolean; meetingId?: string; meetingProject?: string | null; showMeeting?: boolean; titles?: Record<string, string>;
}) {
  const { ws, nameOf, projectOf } = useLookups();
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  const [editing, setEditing] = useState<ActionItem | "new" | null>(null);
  const today = todayIn(ws.profile.timezone);
  const people = (projectId: string | null) => {
    const p = projectOf(projectId);
    return ws.members.filter((m) => !p || m.role === "admin" || p.member_ids.includes(m.user_id));
  };
  const current = editing && editing !== "new" ? editing : null;

  return (
    <Card flush title={`Action items (${items.filter((i) => i.status === "open").length} open)`}
      actions={canAdd && meetingId && <Button small onClick={() => setEditing("new")}><Plus size={13} />Add</Button>}>
      {items.length === 0 ? <Empty title="No action items" /> : (
        <ul className="divide-y divide-line">
          {items.map((i) => {
            const mine = i.assignee_id === ws.userId;
            // Participants amend only what they created; whoever runs the meeting may amend everything.
            const amend = !!canAdd && (!!canEditAll || i.created_by === ws.userId);
            const late = i.status === "open" && i.due_date && i.due_date < today;
            return (
              <li key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                <input type="checkbox" aria-label={`Mark "${i.title}" ${i.status === "done" ? "open" : "done"}`} className="size-4 accent-[var(--accent)]" checked={i.status === "done"} disabled={busy || !isWritable(ws) || !(amend || mine || (showMeeting && isAdmin(ws)))}
                  onChange={(e) => void run((db) => mustAffect(db.from("action_items").update({ status: e.target.checked ? "done" : "open" }).eq("id", i.id).select("id")), e.target.checked ? "Marked done" : "Reopened")} />
                <div className="min-w-44 flex-1">
                  <p className={clsx("text-sm", i.status === "done" && "text-muted line-through")}>{i.title}</p>
                  {showMeeting && <Link href={`/w/${ws.workspace.id}/meetings/${i.meeting_id}`} className="text-xs text-muted hover:underline">{titles?.[i.meeting_id] ?? "Open meeting"}</Link>}
                </div>
                <Person name={nameOf(i.assignee_id)} />
                {i.due_date && (late ? <Badge tone="danger">Overdue · {fmtDate(i.due_date)}</Badge> : <span className="text-xs text-muted">{fmtDate(i.due_date)}</span>)}
                {canAdd && !isClient(ws) && <Badge tone={i.shared_with_client ? "info" : "neutral"}>{i.shared_with_client ? "Shared" : "Internal"}</Badge>}
                {amend && (
                  <span className="flex gap-1">
                    <button type="button" aria-label="Edit action item" className="text-muted hover:text-ink" onClick={() => setEditing(i)}><Pencil size={14} /></button>
                    <button type="button" aria-label="Delete action item" className="text-muted hover:text-danger" onClick={async () => {
                      if (await confirm({ title: "Delete this action item?", confirmLabel: "Delete", danger: true }))
                        await run((db) => mustAffect(db.from("action_items").delete().eq("id", i.id).select("id")), "Deleted");
                    }}><Trash2 size={14} /></button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {editing && (
        <Modal title={current ? "Edit action item" : "New action item"} onClose={() => setEditing(null)}>
          <Form schema={actionSchema} onCancel={() => setEditing(null)}
            defaults={{ title: current?.title ?? "", assignee_id: current?.assignee_id ?? "", due_date: current?.due_date ?? "", shared_with_client: current?.shared_with_client ?? false }}
            fields={[
              { name: "title", label: "What needs to happen?" },
              { name: "assignee_id", label: "Assignee", type: "select", half: true, options: choices(people(meetingProject), "Unassigned") },
              { name: "due_date", label: "Deadline", type: "date", half: true },
              { name: "shared_with_client", label: "Share with client participants", type: "checkbox" },
            ]}
            onSubmit={async (v) => {
              const row = { title: v.title, assignee_id: nullable(v.assignee_id), due_date: nullable(v.due_date), shared_with_client: v.shared_with_client };
              const ok = await run((db) => current
                ? mustAffect(db.from("action_items").update(row).eq("id", current.id).select("id"))
                : must(db.from("action_items").insert({ ...row, meeting_id: meetingId, workspace_id: ws.workspace.id }).select("id")), "Action item saved");
              if (ok) setEditing(null);
            }} />
        </Modal>
      )}
    </Card>
  );
}

function Notes({ meetingId, notes, kind, canWrite, canEditAll }: { meetingId: string; notes: MeetingNote[]; kind: "minutes" | "decision"; canWrite: boolean; canEditAll: boolean }) {
  const { ws, nameOf } = useLookups();
  const { run } = useRun();
  const { confirm } = useFeedback();
  const [editing, setEditing] = useState<MeetingNote | "new" | null>(null);
  const current = editing && editing !== "new" ? editing : null;
  const list = notes.filter((n) => n.kind === kind);
  const title = kind === "minutes" ? "Minutes of meeting" : "Decisions";
  return (
    <Card title={title} actions={canWrite && <Button small onClick={() => setEditing("new")}><Plus size={13} />Add</Button>}>
      {list.length === 0 ? <p className="text-sm text-muted">{kind === "minutes" ? "No notes recorded." : "No decisions recorded."}</p> : (
        <ul className="space-y-4">
          {list.map((n) => (
            <li key={n.id}>
              <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                <span className="font-medium">{nameOf(n.author_id) ?? "System"}</span><span>{fmtDateTime(n.created_at, ws.profile.timezone)}</span>
                {isTeam(ws) && <Badge tone={n.shared_with_client ? "info" : "warning"}>{n.shared_with_client ? "Shared with client" : "Internal"}</Badge>}
                {canWrite && (canEditAll || n.author_id === ws.userId) && (
                  <span className="ml-auto flex gap-2">
                    <button type="button" aria-label="Edit note" className="hover:text-ink" onClick={() => setEditing(n)}><Pencil size={13} /></button>
                    <button type="button" aria-label="Delete note" className="hover:text-danger" onClick={async () => {
                      if (await confirm({ title: "Delete this note?", confirmLabel: "Delete", danger: true }))
                        await run((db) => mustAffect(db.from("meeting_notes").delete().eq("id", n.id).select("id")), "Note deleted");
                    }}><Trash2 size={13} /></button>
                  </span>
                )}
              </div>
              <p className="text-sm break-words whitespace-pre-wrap">{n.body}</p>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <Modal title={current ? `Edit ${kind === "minutes" ? "notes" : "decision"}` : kind === "minutes" ? "Add notes" : "Record a decision"} onClose={() => setEditing(null)} wide>
          <Form schema={noteSchema} onCancel={() => setEditing(null)}
            defaults={{ kind, body: current?.body ?? "", shared_with_client: current?.shared_with_client ?? false }}
            fields={[
              { name: "body", label: kind === "minutes" ? "Notes" : "Decision", type: "textarea", rows: kind === "minutes" ? 8 : 3 },
              { name: "shared_with_client", label: "Share with client participants", type: "checkbox" },
            ]}
            onSubmit={async (v) => {
              const ok = await run((db) => current
                ? mustAffect(db.from("meeting_notes").update({ body: v.body, shared_with_client: v.shared_with_client }).eq("id", current.id).select("id"))
                : must(db.from("meeting_notes").insert({ ...v, meeting_id: meetingId, workspace_id: ws.workspace.id }).select("id")), "Saved");
              if (ok) setEditing(null);
            }} />
        </Modal>
      )}
    </Card>
  );
}

export function MeetingView({ meeting, participants, notes, actions }: { meeting: Meeting; participants: Participant[]; notes: MeetingNote[]; actions: ActionItem[] }) {
  const { ws, nameOf, projectOf } = useLookups();
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  const router = useRouter();
  const mine = participants.find((p) => p.user_id === ws.userId);
  const canEditMeeting = isWritable(ws) && (isAdmin(ws) || (meeting.organizer_id === ws.userId && isTeam(ws)) || (!!meeting.project_id && canManageProject(ws, meeting.project_id)));
  const canWrite = canEditMeeting || (isWritable(ws) && isTeam(ws) && !!mine);
  const zone = ws.profile.timezone;
  const setStatus = (status: string, message: string) => run((db) => mustAffect(db.from("meetings").update({ status }).eq("id", meeting.id).select("id")), message);

  return (
    <>
      <PageHeader title={meeting.title}
        description={<span className="inline-flex flex-wrap items-center gap-2"><Status options={MEETING_TYPES} value={meeting.meeting_type} /><Status options={MEETING_STATUSES} value={meeting.status} />{fmtDateTime(meeting.starts_at, zone)} – {fmtTime(meeting.ends_at, zone)}</span>}
        actions={<>
          {meeting.meeting_url && meeting.status === "scheduled" && <a className={buttonClass("primary")} href={meeting.meeting_url} target="_blank" rel="noopener noreferrer">Join meeting<ExternalLink size={14} /></a>}
          {canEditMeeting && meeting.status === "scheduled" && <Button disabled={busy} onClick={() => void setStatus("completed", "Meeting marked completed")}>Mark completed</Button>}
          {canEditMeeting && meeting.status === "scheduled" && <Button disabled={busy} onClick={async () => { if (await confirm({ title: "Cancel this meeting?", body: "Participants are notified.", confirmLabel: "Cancel meeting", danger: true })) await setStatus("cancelled", "Meeting cancelled"); }}>Cancel meeting</Button>}
          {canEditMeeting && <DialogButton label={<><Pencil size={14} />Edit</>} dialog={(close) => <MeetingDialog meeting={meeting} participantIds={participants.map((p) => p.user_id)} onClose={close} />} />}
          {canEditMeeting && (
            <Button variant="danger" aria-label="Delete meeting" disabled={busy} onClick={async () => {
              if (!(await confirm({ title: "Delete this meeting?", body: "Its notes, decisions and action items are deleted too.", confirmLabel: "Delete", danger: true }))) return;
              if (await run((db) => mustAffect(db.from("meetings").delete().eq("id", meeting.id).select("id")), "Meeting deleted")) router.push(`/w/${ws.workspace.id}/meetings`);
            }}><Trash2 size={14} /></Button>
          )}
        </>} />
      {mine && meeting.status === "scheduled" && isWritable(ws) && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <Notice>Your response: <strong>{mine.response}</strong></Notice>
          {(["accepted", "declined"] as const).filter((r) => r !== mine.response).map((r) => (
            <Button key={r} small disabled={busy} onClick={() => void run((db) => mustAffect(db.from("meeting_participants").update({ response: r }).eq("meeting_id", meeting.id).eq("user_id", ws.userId).select("user_id")), "Response saved")}>{r === "accepted" ? "Accept" : "Decline"}</Button>
          ))}
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_20rem]">
        <div className="min-w-0 space-y-4">
          <Card title="Agenda">
            {meeting.description && <p className="mb-3 text-sm whitespace-pre-wrap text-muted">{meeting.description}</p>}
            <p className="text-sm break-words whitespace-pre-wrap">{meeting.agenda || <span className="text-muted">No agenda yet.</span>}</p>
          </Card>
          <Notes meetingId={meeting.id} notes={notes} kind="minutes" canWrite={canWrite} canEditAll={canEditMeeting} />
          <Notes meetingId={meeting.id} notes={notes} kind="decision" canWrite={canWrite} canEditAll={canEditMeeting} />
          <ActionItems items={actions} meetingId={meeting.id} meetingProject={meeting.project_id} canAdd={canWrite} canEditAll={canEditMeeting} />
        </div>
        <div className="space-y-4">
          <Card title="Details"><dl>
            <Row label="Project">{projectOf(meeting.project_id)?.name ?? "Whole workspace"}</Row>
            <Row label="Organizer">{nameOf(meeting.organizer_id) ?? "—"}</Row>
            <Row label="Date">{fmtDate(dateKey(meeting.starts_at, zone))}</Row>
            <Row label="Your time">{fmtTime(meeting.starts_at, zone)} – {fmtTime(meeting.ends_at, zone)} ({zone})</Row>
            {meeting.timezone !== zone && <Row label="Meeting zone">{fmtTime(meeting.starts_at, meeting.timezone)} – {fmtTime(meeting.ends_at, meeting.timezone)} ({meeting.timezone})</Row>}
            <Row label="Link">{meeting.meeting_url ? <a className="break-all text-accent-text hover:underline" href={meeting.meeting_url} target="_blank" rel="noopener noreferrer">{meeting.meeting_url}</a> : "—"}</Row>
          </dl></Card>
          <Card title={`Participants (${participants.length})`}>
            <ul className="space-y-2">{participants.map((p) => (
              <li key={p.user_id} className="flex items-center justify-between gap-2"><Person name={nameOf(p.user_id)} /><Badge tone={p.response === "accepted" ? "success" : p.response === "declined" ? "danger" : "neutral"}>{p.response}</Badge></li>
            ))}</ul>
          </Card>
          {!canScheduleMeeting(ws) && !canWrite && <p className="text-xs text-muted">Only the organizer, project managers and admins can change this meeting.</p>}
        </div>
      </div>
    </>
  );
}
