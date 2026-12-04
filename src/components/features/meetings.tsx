"use client";
import clsx from "clsx";
import { CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, ExternalLink, Link2, ListChecks, MoreHorizontal, Pencil, Plus, Repeat, SearchX, SquareArrowOutUpRight, Trash2, Video } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { MEETING_STATUSES, MEETING_TYPES, optionOf } from "@/lib/constants";
import { addDays, dateKey, fmtDate, fmtDateTime, fmtTime, todayIn } from "@/lib/format";
import { blockReason } from "@/lib/email/eligibility";
import { describeRule, durationLabel, joinUrl, meetingState, minutesOf } from "@/lib/meetings";
import { can, canp, canRescheduleMeeting, canScheduleMeeting, isClient, isTeam, isWritable } from "@/lib/permissions";
import { actionSchema, noteSchema, nullable } from "@/lib/schemas";
import { weekOf } from "@/lib/metrics";
import type { ActionItem, Attachment, Meeting, MeetingNote, Participant } from "@/lib/types";
import { DataTable, type Column } from "../data-table";
import { MeetingDialog, NewMeetingButton } from "../dialogs/meeting-dialog";
import { CancelMeetingDialog, CopyLinkButton, GoogleSyncNotice, useCopyLink, type SyncDetail } from "./meeting-google";
import { Modal, useFeedback } from "../feedback";
import { Form } from "../form";
import { useLive, useLiveOne } from "../live";
import { useMeetingInvites } from "../meeting-invites";
import { Menu, type MenuItem } from "../menu";
import { ActiveFilters, Filters, SearchInput, Segmented, Select, Toolbar, type FilterDef } from "../toolbar";
import { AvatarGroup, Badge, Button, buttonClass, Card, Empty, IconButton, iconButtonClass, Person, Row, rowLink, Status, textLink } from "../ui";
import { must, mustAffect, useRun } from "../use-run";
import { useTrash } from "../use-trash";
import { canOpen, choices, DialogButton, useLookups } from "../workspace-context";
import { Files } from "./files";

export type Attendance = Pick<Participant, "meeting_id" | "user_id" | "response">;

/** Who runs a meeting's records (notes, files, trash), mirroring app.can_edit_meeting. */
function useCanEditMeeting() {
  const { ws } = useLookups();
  return (m: Meeting) => isWritable(ws) && ((can(ws, "project.access_all") && can(ws, "meeting.manage")) || (m.organizer_id === ws.userId && isTeam(ws)) || canp(ws, m.project_id, "meeting.manage"));
}

/** Who may change or cancel it. For Google meetings this includes a client who organised their own. */
function useCanReschedule() {
  const { ws } = useLookups();
  const edits = useCanEditMeeting();
  return (m: Meeting) => (m.provider === "google_meet" ? canRescheduleMeeting(ws, m) : edits(m));
}

const cancelled = (id: string) => ({ optimistic: { table: "meetings", id, patch: { status: "cancelled" } } });
const attendanceId = (a: Pick<Participant, "meeting_id" | "user_id">) => `${a.meeting_id}:${a.user_id}`;

function MeetingMenu({ meeting, participantIds }: { meeting: Meeting; participantIds: string[] }) {
  const { ws } = useLookups();
  const invite = useMeetingInvites();
  const { run } = useRun();
  const { confirm } = useFeedback();
  const { trash } = useTrash();
  const router = useRouter();
  const editable = useCanEditMeeting()(meeting);
  const reschedule = useCanReschedule()(meeting);
  const google = meeting.provider === "google_meet";
  const upcoming = meeting.status === "scheduled" && (!google || meeting.ends_at > new Date().toISOString());
  const copy = useCopyLink();
  const url = joinUrl(meeting);
  const [editing, setEditing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const items: MenuItem[] = [{ label: "View details", icon: SquareArrowOutUpRight, onSelect: () => router.push(`/w/${ws.workspace.id}/meetings/${meeting.id}`) }];
  if (url) items.push({ label: "Join meeting", icon: ExternalLink, onSelect: () => void window.open(url, "_blank", "noopener,noreferrer") }, { label: "Copy link", icon: Link2, onSelect: () => copy(url) });
  if (reschedule && (upcoming || !google)) items.push({ label: "Edit", icon: Pencil, onSelect: () => setEditing(true) });
  if (reschedule && upcoming) items.push({ label: "Cancel meeting", onSelect: async () => {
    if (google) return setCancelling(true);
    if (await confirm({ title: "Cancel this meeting?", body: "Participants are notified.", confirmLabel: "Cancel meeting", danger: true })) {
      if (await run((db) => mustAffect(db.from("meetings").update({ status: "cancelled" }).eq("id", meeting.id).select("id")), "Meeting cancelled", cancelled(meeting.id))) void invite(meeting.id, "cancel");
    }
  } });
  if (editable) items.push({ type: "separator" }, { label: "Delete", icon: Trash2, danger: true, onSelect: () => void trash("meeting", meeting.id, meeting.title, `${meeting.series_id ? "Only this occurrence is deleted. " : ""}Its notes, decisions, action items and files go with it and come back when restored.`) });
  return (
    <>
      <Menu label={`Actions for ${meeting.title}`} items={items} trigger={<MoreHorizontal size={16} aria-hidden />} triggerClass={iconButtonClass} />
      {editing && <MeetingDialog meeting={meeting} participantIds={participantIds} onClose={() => setEditing(false)} />}
      {cancelling && <CancelMeetingDialog meeting={meeting} onClose={() => setCancelling(false)} />}
    </>
  );
}

export function MeetingTable({ meetings: source, attendance: invited, newestFirst, show = "all" }: { meetings: Meeting[]; attendance: Attendance[]; newestFirst?: boolean; show?: "upcoming" | "past" | "all" }) {
  const { ws, projectOf, nameOf } = useLookups();
  const upcoming = (m: Meeting) => m.status === "scheduled" && m.ends_at >= new Date().toISOString();
  const meetings = useLive("meetings", source, (m) => show === "all" || upcoming(m) === (show === "upcoming"));
  const attendance = useLive("attendance", invited, () => true, attendanceId);
  const zone = ws.profile.timezone;
  const base = `/w/${ws.workspace.id}`;
  const [term, setTerm] = useState("");
  const [values, setValues] = useState<Record<string, string>>({ project: "", type: "", status: "", participant: "", from: "", to: "" });
  const change = (key: string, value: string) => setValues((v) => ({ ...v, [key]: value }));
  const people = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const a of attendance) map.set(a.meeting_id, [...(map.get(a.meeting_id) ?? []), a.user_id]);
    return map;
  }, [attendance]);
  const defs: FilterDef[] = [
    { key: "project", label: "Project", options: ws.projects.map((p) => ({ value: p.id, label: p.name })) },
    { key: "type", label: "Type", options: MEETING_TYPES },
    { key: "status", label: "Status", options: MEETING_STATUSES },
    { key: "participant", label: "Participant", options: choices(ws.members) },
    { key: "from", label: "From", type: "date" },
    { key: "to", label: "Until", type: "date" },
  ];
  const q = term.trim().toLowerCase();
  const rows = meetings.filter((m) => (!q || m.title.toLowerCase().includes(q)) && (!values.project || m.project_id === values.project) && (!values.type || m.meeting_type === values.type) &&
    (!values.status || m.status === values.status) && (!values.participant || people.get(m.id)?.includes(values.participant)) &&
    (!values.from || dateKey(m.starts_at, zone) >= values.from) && (!values.to || dateKey(m.starts_at, zone) <= values.to));
  const attendees = (m: Meeting) => (people.get(m.id) ?? []).map((id) => nameOf(id)!);
  const projectName = (m: Meeting) => projectOf(m.project_id)?.name ?? "Workspace";
  const join = (m: Meeting) => (joinUrl(m) ? <a href={joinUrl(m)} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", true)}>Join<ExternalLink size={11} aria-hidden /></a> : null);
  const state = (m: Meeting) => { const s = meetingState(m); return <Badge dot tone={s.tone}>{s.label}</Badge>; };
  const repeats = (m: Meeting) => (m.series_id ? <span title={describeRule(m.series_rule)}><Repeat size={12} className="inline" aria-hidden /> {m.series_rule ? describeRule(m.series_rule) : "Repeats"}</span> : null);
  const columns: Column<Meeting>[] = [
    { key: "title", header: "Meeting", sort: (m) => m.title.toLowerCase(), className: "w-full min-w-44", cell: (m) => <div className="max-w-sm"><Link className={rowLink} href={`${base}/meetings/${m.id}`}>{m.title}</Link><p className="truncate text-[11px] text-faint">{optionOf(MEETING_TYPES, m.meeting_type).label}{m.series_id && <> · {repeats(m)}</>}</p></div> },
    { key: "project", header: "Project", from: "xl", sort: projectName, cell: (m) => <span className="whitespace-nowrap text-muted">{projectName(m)}</span> },
    { key: "date", header: "Date", sort: (m) => m.starts_at, cell: (m) => <span className="whitespace-nowrap">{fmtDate(dateKey(m.starts_at, zone))}</span> },
    { key: "time", header: "Time", from: "md", cell: (m) => <span className="whitespace-nowrap tabular-nums">{fmtTime(m.starts_at, zone)}–{fmtTime(m.ends_at, zone)}<span className="block text-[11px] text-faint">{durationLabel(minutesOf(m))} · {zone}</span></span> },
    { key: "organizer", header: "Organizer", from: "2xl", sort: (m) => nameOf(m.organizer_id) ?? "~", cell: (m) => <span className="block max-w-40 whitespace-nowrap"><Person name={nameOf(m.organizer_id)} empty="—" /></span> },
    { key: "people", header: "Attendees", from: "lg", sort: (m) => attendees(m).length, cell: (m) => <span className="flex items-center gap-1.5"><AvatarGroup names={attendees(m)} /><span className="text-[11px] text-faint">{attendees(m).length}</span></span> },
    { key: "status", header: "Status", from: "md", sort: (m) => meetingState(m).label, cell: state },
    { key: "link", header: "Link", from: "lg", cell: (m) => join(m) ?? <span className="text-faint">—</span> },
    { key: "actions", header: <span className="sr-only">Actions</span>, className: "text-right", cell: (m) => <MeetingMenu meeting={m} participantIds={people.get(m.id) ?? []} /> },
  ];
  return (
    <>
      <Toolbar><SearchInput value={term} onChange={setTerm} placeholder="Search meetings" /><Filters defs={defs} values={values} onChange={change} /></Toolbar>
      <ActiveFilters defs={defs} values={values} onChange={change} />
      <DataTable label="Meetings" rows={rows} columns={columns} rowKey={(m) => m.id} href={(m) => `${base}/meetings/${m.id}`} initialSort={{ key: "date", desc: newestFirst }}
        empty={meetings.length === 0 ? <Empty icon={Video} title="No meetings here" action={<NewMeetingButton />} /> : <Empty icon={SearchX} title="No meetings match" />}
        card={(m) => (
          <div className="flex items-start gap-2"><div className="min-w-0 flex-1"><Link className={rowLink} href={`${base}/meetings/${m.id}`}>{m.title}</Link><p className="text-[11px] text-faint">{fmtDateTime(m.starts_at, zone)} ({zone}) · {durationLabel(minutesOf(m))}</p>
            <p className="text-[11px] text-faint">{projectName(m)} · {nameOf(m.organizer_id) ?? "No organiser"} · {attendees(m).length} attending{m.series_id && <> · {repeats(m)}</>}</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">{state(m)}<AvatarGroup names={attendees(m)} />{join(m)}</div></div>
            <MeetingMenu meeting={m} participantIds={people.get(m.id) ?? []} /></div>
        )} />
    </>
  );
}

export type CalendarView = "month" | "week" | "day" | "agenda";

const longDate = (day: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));

export function Calendar({ meetings: source, attendance: invited, view, date }: { meetings: Meeting[]; attendance: Attendance[]; view: CalendarView; date: string }) {
  const { ws, projectOf, nameOf } = useLookups();
  const meetings = useLive("meetings", source, () => true);
  const attendance = useLive("attendance", invited, () => true, attendanceId);
  const router = useRouter();
  const zone = ws.profile.timezone;
  const today = todayIn(zone);
  const base = `/w/${ws.workspace.id}`;
  const [project, setProject] = useState("");
  const [adding, setAdding] = useState<string | null>(null);
  const creatable = canScheduleMeeting(ws);
  const byDay = useMemo(() => {
    const map = new Map<string, Meeting[]>();
    for (const m of [...meetings].sort((a, b) => a.starts_at.localeCompare(b.starts_at))) {
      if (project && m.project_id !== project) continue;
      const k = dateKey(m.starts_at, zone);
      map.set(k, [...(map.get(k) ?? []), m]);
    }
    return map;
  }, [meetings, project, zone]);

  const month = date.slice(0, 7), first = `${month}-01`;
  const monthDays = useMemo(() => {
    const start = weekOf(first), next = `${addDays(first, 31).slice(0, 7)}-01`;
    const out: string[] = [];
    for (let d = start; out.length < 42 && (d < next || out.length % 7 !== 0); d = addDays(d, 1)) out.push(d);
    return out;
  }, [first]);
  const week = Array.from({ length: 7 }, (_, i) => addDays(weekOf(date), i));
  const upcoming = [...byDay.keys()].filter((d) => d >= today).sort();

  const href = (v: CalendarView, d?: string) => `${base}/calendar?view=${v}${d ? `&date=${d}` : ""}`;
  const step = (direction: 1 | -1) => view === "day" ? addDays(date, direction) : view === "week" ? addDays(date, 7 * direction) : direction === 1 ? addDays(first, 32).slice(0, 8) + "01" : addDays(first, -1).slice(0, 8) + "01";
  const title = view === "day" ? longDate(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })
    : view === "week" ? `${longDate(week[0], { day: "numeric", month: "short" })} – ${longDate(week[6], { day: "numeric", month: "short", year: "numeric" })}`
    : view === "agenda" ? "Upcoming" : longDate(first, { month: "long", year: "numeric" });

  const event = (m: Meeting, detailed?: boolean) => (
    <Link key={m.id} href={`${base}/meetings/${m.id}`} title={`${m.title} · ${fmtTime(m.starts_at, zone)} · ${projectOf(m.project_id)?.name ?? "Workspace"}`}
      className={clsx("block min-w-0 rounded border-l-2 border-accent bg-accent-soft px-1.5 py-1 text-[11px] leading-tight hover:brightness-95", m.status === "cancelled" && "line-through opacity-55", m.status === "completed" && "!border-faint !bg-surface-2")}>
      <span className="block truncate"><span className="tabular-nums text-muted">{fmtTime(m.starts_at, zone)}</span> <span className="font-medium">{m.title}</span></span>
      {detailed && <span className="mt-0.5 block truncate text-muted">{projectOf(m.project_id)?.name ?? "Workspace"} · {optionOf(MEETING_TYPES, m.meeting_type).label}</span>}
      {detailed && <span className="mt-1 block"><AvatarGroup names={attendance.filter((a) => a.meeting_id === m.id).map((a) => nameOf(a.user_id)!)} max={4} size={18} empty="" /></span>}
    </Link>
  );
  const dayNumber = (d: string) => (
    <Link href={href("day", d)} aria-label={longDate(d, { day: "numeric", month: "long" })} aria-current={d === today ? "date" : undefined}
      className={clsx("inline-flex size-5 items-center justify-center rounded-full text-[11px] hover:bg-hover", d === today ? "bg-accent font-semibold text-accent-fg hover:bg-accent-hover" : "text-muted")}>{Number(d.slice(8))}</Link>
  );
  const addButton = (d: string, className?: string) => creatable && <IconButton label={`Schedule a meeting on ${longDate(d, { day: "numeric", month: "long" })}`} className={clsx("!size-5", className)} onClick={() => setAdding(d)}><Plus size={12} /></IconButton>;
  const dayList = (days: string[], emptyTitle: string) => days.every((d) => !byDay.has(d)) ? <Empty icon={CalendarDays} title={emptyTitle} /> : (
    <div className="divide-y divide-line">
      {days.filter((d) => byDay.has(d)).map((d) => (
        <div key={d} className="grid grid-cols-1 gap-2 px-4 py-3 sm:grid-cols-[9rem_minmax(0,1fr)]">
          <p className={clsx("text-xs font-semibold", d === today && "text-accent-text")}>{d === today ? "Today · " : ""}{longDate(d, { weekday: "short", day: "numeric", month: "short" })}</p>
          <ul className="space-y-1.5">{byDay.get(d)!.map((m) => <li key={m.id}>{event(m, true)}</li>)}</ul>
        </div>
      ))}
    </div>
  );

  return (
    <>
      <Toolbar end={<Segmented label="Calendar view" value={view} onChange={(v) => router.push(href(v, date))} options={[{ value: "month", label: "Month" }, { value: "week", label: "Week" }, { value: "day", label: "Day" }, { value: "agenda", label: "Agenda" }]} />}>
        <Link className={buttonClass()} href={href(view)}>Today</Link>
        {view !== "agenda" && <span className="flex">
          <Link className={`${buttonClass()} !rounded-r-none !px-2`} href={href(view, step(-1))} aria-label="Previous"><ChevronLeft size={15} /></Link>
          <Link className={`${buttonClass()} -ml-px !rounded-l-none !px-2`} href={href(view, step(1))} aria-label="Next"><ChevronRight size={15} /></Link>
        </span>}
        <h2 className="min-w-40 text-sm font-semibold" aria-live="polite">{title}</h2>
        <Select label="Project" value={project} onChange={setProject} options={ws.projects.map((p) => ({ value: p.id, label: p.name }))} />
      </Toolbar>
      <div className="card overflow-hidden">
        {view === "month" && (
          <>
            <div className="hidden grid-cols-7 sm:grid">
              {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="border-b border-line bg-surface-2 px-2 py-1.5 text-xs font-medium text-muted">{d}</div>)}
              {monthDays.map((d) => {
                const list = byDay.get(d) ?? [];
                return (
                  <div key={d} className={clsx("group min-h-28 min-w-0 space-y-1 border-r border-b border-line p-1.5 [&:nth-child(7n)]:border-r-0", !d.startsWith(month) && "bg-surface-2")}>
                    <div className="flex items-center justify-between">{dayNumber(d)}{addButton(d, "opacity-0 focus-visible:opacity-100 group-hover:opacity-100")}</div>
                    {list.slice(0, 3).map((m) => event(m))}
                    {list.length > 3 && <Link href={href("day", d)} className={textLink}>+{list.length - 3} more</Link>}
                  </div>
                );
              })}
            </div>
            {/* Phones get the same month as a day list. */}
            <div className="sm:hidden">{dayList(monthDays.filter((d) => d.startsWith(month)), "No meetings this month")}</div>
          </>
        )}
        {view === "week" && (
          <>
            <div className="hidden grid-cols-7 lg:grid">
              {week.map((d) => (
                <div key={d} className="group min-h-80 min-w-0 border-r border-line last:border-r-0">
                  <div className="flex items-center gap-1.5 border-b border-line bg-surface-2 px-2 py-1.5 text-xs text-muted">{longDate(d, { weekday: "short" })}{dayNumber(d)}<span className="ml-auto">{addButton(d)}</span></div>
                  <div className="space-y-1.5 p-1.5">{byDay.get(d)?.map((m) => event(m, true))}</div>
                </div>
              ))}
            </div>
            <div className="lg:hidden">{dayList(week, "No meetings this week")}</div>
          </>
        )}
        {view === "day" && (byDay.has(date) ? (
          <ul className="divide-y divide-line">
            {byDay.get(date)!.map((m) => (
              <li key={m.id} className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-start gap-3 px-4 py-3">
                <span className="text-xs tabular-nums text-muted">{fmtTime(m.starts_at, zone)}<br />{fmtTime(m.ends_at, zone)}</span>
                {event(m, true)}
              </li>
            ))}
          </ul>
        ) : <Empty icon={CalendarDays} title="Nothing scheduled this day" action={creatable && <Button onClick={() => setAdding(date)}><CalendarPlus size={14} />Schedule a meeting</Button>} />)}
        {view === "agenda" && dayList(upcoming, "No upcoming meetings")}
      </div>
      {adding && <MeetingDialog date={adding} projectId={project || undefined} onClose={() => setAdding(null)} />}
    </>
  );
}

export function ActionItems({ items, canAdd, canEditAll, meetingId, meetingProject = null, showMeeting, titles }: {
  items: ActionItem[]; canAdd?: boolean; canEditAll?: boolean; meetingId?: string; meetingProject?: string | null; showMeeting?: boolean; titles?: Record<string, string>;
}) {
  const { ws, nameOf, projectOf } = useLookups();
  const rows = useLive("action_items", items, (i) => i.meeting_id === meetingId);
  const { run, busy } = useRun();
  const { trash } = useTrash();
  const [editing, setEditing] = useState<ActionItem | "new" | null>(null);
  const today = todayIn(ws.profile.timezone);
  const people = (projectId: string | null) => {
    const p = projectOf(projectId);
    return ws.members.filter((m) => !p || canOpen(p, m));
  };
  const current = editing && editing !== "new" ? editing : null;

  return (
    <Card flush title={`Action items (${rows.filter((i) => i.status === "open").length} open)`}
      actions={canAdd && meetingId && <Button small onClick={() => setEditing("new")}><Plus size={13} />Add</Button>}>
      {rows.length === 0 ? <Empty compact icon={ListChecks} title="No action items" /> : (
        <ul className="divide-y divide-line">
          {rows.map((i) => {
            const mine = i.assignee_id === ws.userId;
            // Participants amend only what they created; whoever runs the meeting may amend everything.
            const amend = !!canAdd && (!!canEditAll || i.created_by === ws.userId);
            const late = i.status === "open" && i.due_date && i.due_date < today;
            return (
              <li key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                <input type="checkbox" aria-label={`Mark "${i.title}" ${i.status === "done" ? "open" : "done"}`} className="check" checked={i.status === "done"} disabled={busy || !isWritable(ws) || !(amend || mine || (showMeeting && can(ws, "project.access_all") && can(ws, "meeting.manage")))}
                  onChange={(e) => { const status = e.target.checked ? "done" : "open"; void run((db) => mustAffect(db.from("action_items").update({ status }).eq("id", i.id).select("id")), status === "done" ? "Marked done" : "Reopened", { optimistic: { table: "action_items", id: i.id, patch: { status } }, sound: status === "done" ? "complete" : undefined }); }} />
                <div className="min-w-44 flex-1">
                  <p className={clsx("text-[13px]", i.status === "done" && "text-muted line-through")}>{i.title}</p>
                  {showMeeting && <Link href={`/w/${ws.workspace.id}/meetings/${i.meeting_id}`} className="text-[11px] text-faint hover:underline">{titles?.[i.meeting_id] ?? "Open meeting"}</Link>}
                </div>
                <Person name={nameOf(i.assignee_id)} />
                {i.due_date && (late ? <Badge tone="danger">Overdue · {fmtDate(i.due_date)}</Badge> : <span className="text-xs text-muted">{fmtDate(i.due_date)}</span>)}
                {canAdd && !isClient(ws) && <Badge tone={i.shared_with_client ? "info" : "neutral"}>{i.shared_with_client ? "Shared" : "Internal"}</Badge>}
                {amend && (
                  <span className="flex gap-1">
                    <IconButton label="Edit action item" onClick={() => setEditing(i)}><Pencil size={14} /></IconButton>
                    <IconButton label="Delete action item" danger onClick={() => void trash("action_item", i.id, "this action item")}><Trash2 size={14} /></IconButton>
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
              { name: "title", label: "What needs to happen?", required: true },
              { name: "assignee_id", label: "Assignee", type: "select", half: true, options: choices(people(meetingProject), "Unassigned") },
              { name: "due_date", label: "Deadline", type: "date", half: true },
              { name: "shared_with_client", label: "Share with client participants", type: "checkbox" },
            ]}
            onSubmit={async (v) => {
              const row = { title: v.title, assignee_id: nullable(v.assignee_id), due_date: nullable(v.due_date), shared_with_client: v.shared_with_client };
              const ok = await run(async (db, apply) => {
                if (current) return mustAffect(db.from("action_items").update(row).eq("id", current.id).select("id"));
                const created = await must<ActionItem>(db.from("action_items").insert({ ...row, meeting_id: meetingId, workspace_id: ws.workspace.id }).select("*").single());
                apply({ table: "action_items", id: created.id, insert: created });
              }, "Action item saved", { optimistic: current ? { table: "action_items", id: current.id, patch: row } : undefined });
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
  const { trash } = useTrash();
  const [editing, setEditing] = useState<MeetingNote | "new" | null>(null);
  const current = editing && editing !== "new" ? editing : null;
  const list = useLive("meeting_notes", notes, (n) => n.meeting_id === meetingId).filter((n) => n.kind === kind);
  const title = kind === "minutes" ? "Minutes of meeting" : "Decisions";
  return (
    <Card title={title} flush actions={canWrite && <Button small onClick={() => setEditing("new")}><Plus size={13} />Add</Button>}>
      {list.length === 0 ? <p className="px-4 py-3 text-[13px] text-faint">{kind === "minutes" ? "No notes recorded." : "No decisions recorded."}</p> : (
        <ul className="divide-y divide-line">
          {list.map((n) => (
            <li key={n.id} className="px-4 py-3">
              <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                <span className="font-medium">{nameOf(n.author_id) ?? "System"}</span><span>{fmtDateTime(n.created_at, ws.profile.timezone)}</span>
                {isTeam(ws) && <Badge tone={n.shared_with_client ? "info" : "warning"}>{n.shared_with_client ? "Shared with client" : "Internal"}</Badge>}
                {canWrite && (canEditAll || n.author_id === ws.userId) && (
                  <span className="ml-auto flex gap-1">
                    <IconButton label="Edit note" className="!size-6" onClick={() => setEditing(n)}><Pencil size={13} /></IconButton>
                    <IconButton label="Delete note" danger className="!size-6" onClick={() => void trash("meeting_note", n.id, "this note")}><Trash2 size={13} /></IconButton>
                  </span>
                )}
              </div>
              <p className="text-[13px] leading-6 break-words whitespace-pre-wrap">{n.body}</p>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <Modal title={current ? `Edit ${kind === "minutes" ? "notes" : "decision"}` : kind === "minutes" ? "Add notes" : "Record a decision"} onClose={() => setEditing(null)} wide>
          <Form schema={noteSchema} onCancel={() => setEditing(null)}
            defaults={{ kind, body: current?.body ?? "", shared_with_client: current?.shared_with_client ?? false }}
            fields={[
              { name: "body", label: kind === "minutes" ? "Notes" : "Decision", type: "textarea", rows: kind === "minutes" ? 8 : 3, required: true },
              { name: "shared_with_client", label: "Share with client participants", type: "checkbox" },
            ]}
            onSubmit={async (v) => {
              const changes = { body: v.body, shared_with_client: v.shared_with_client };
              const ok = await run(async (db, apply) => {
                if (current) return mustAffect(db.from("meeting_notes").update(changes).eq("id", current.id).select("id"));
                const created = await must<MeetingNote>(db.from("meeting_notes").insert({ ...v, meeting_id: meetingId, workspace_id: ws.workspace.id }).select("*").single());
                apply({ table: "meeting_notes", id: created.id, insert: created });
              }, "Saved", { optimistic: current ? { table: "meeting_notes", id: current.id, patch: changes } : undefined });
              if (ok) setEditing(null);
            }} />
        </Modal>
      )}
    </Card>
  );
}

export type MeetingEmail = { user_id: string; method: "REQUEST" | "CANCEL"; status: "queued" | "sending" | "sent" | "failed" | "skipped"; error: string | null };

/** What happened to one person's invitation email. "Emailed" means the mail service accepted it. */
function EmailState({ email }: { email: MeetingEmail }) {
  const what = email.method === "CANCEL" ? "Cancellation" : "Invitation";
  const [tone, label] = email.status === "sent" ? ["success" as const, `${what} emailed`]
    : email.status === "failed" ? ["danger" as const, "Email failed"]
    : email.status === "skipped" ? ["neutral" as const, "Not emailed"]
    : ["info" as const, "Email waiting"];
  return <p className={clsx("text-[11px]", tone === "danger" ? "text-danger" : "text-faint")} title={email.error ?? undefined}>{label}{email.error && email.status !== "sent" ? `: ${email.error}` : ""}</p>;
}

export function MeetingView({ meeting: source, participants: invited, notes, actions, files, invitations = [], sync = null, guests = [] }: { meeting: Meeting; participants: Participant[]; notes: MeetingNote[]; actions: ActionItem[]; files: Attachment[]; invitations?: MeetingEmail[]; sync?: SyncDetail | null; guests?: string[] }) {
  const { ws, nameOf, projectOf } = useLookups();
  const meeting = useLiveOne("meetings", source);
  const participants = useLive("attendance", invited, (p) => p.meeting_id === source.id, attendanceId);
  const invite = useMeetingInvites();
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  const { trash } = useTrash();
  const router = useRouter();
  const mine = participants.find((p) => p.user_id === ws.userId);
  const canEditMeeting = useCanEditMeeting()(meeting);
  const canWrite = canEditMeeting || (isWritable(ws) && !!mine && (meeting.project_id ? canp(ws, meeting.project_id, "meeting.contribute") : can(ws, "meeting.contribute")));
  const reschedules = useCanReschedule()(meeting);
  const google = meeting.provider === "google_meet";
  const upcoming = meeting.status === "scheduled" && (!google || meeting.ends_at > new Date().toISOString());
  const url = joinUrl(meeting);
  const state = meetingState(meeting);
  const [cancelling, setCancelling] = useState(false);
  const zone = ws.profile.timezone;
  const setStatus = (status: string, message: string) => run((db) => mustAffect(db.from("meetings").update({ status }).eq("id", meeting.id).select("id")), message, { optimistic: { table: "meetings", id: meeting.id, patch: { status } } });

  return (
    <>
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted"><Badge dot tone={state.tone}>{state.label}</Badge>{google && <Badge tone="info">Google Meet</Badge>}<Status options={MEETING_TYPES} value={meeting.meeting_type} /><span>{projectOf(meeting.project_id)?.name ?? "Whole workspace"}</span></p>
          <h1 className="mt-1.5 text-[21px] leading-7 font-semibold tracking-tight break-words">{meeting.title}</h1>
          <p className="mt-1 text-[13px] text-muted">{fmtDate(dateKey(meeting.starts_at, zone))} · {fmtTime(meeting.starts_at, zone)} – {fmtTime(meeting.ends_at, zone)} ({zone})</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {url && <a className={buttonClass("primary")} href={url} target="_blank" rel="noopener noreferrer"><Video size={14} />Join meeting</a>}
          <CopyLinkButton meeting={meeting} />
          {canEditMeeting && meeting.status === "scheduled" && <Button disabled={busy} onClick={() => void setStatus("completed", "Meeting marked completed")}>Mark completed</Button>}
          {reschedules && upcoming && <Button disabled={busy} onClick={async () => {
            if (google) return setCancelling(true);
            if (await confirm({ title: "Cancel this meeting?", body: "Participants are notified.", confirmLabel: "Cancel meeting", danger: true }) && await setStatus("cancelled", "Meeting cancelled")) void invite(meeting.id, "cancel");
          }}>Cancel meeting</Button>}
          {reschedules && (upcoming || !google) && <DialogButton label={<><Pencil size={14} />Edit</>} dialog={(close) => <MeetingDialog meeting={meeting} participantIds={participants.map((p) => p.user_id)} onClose={close} />} />}
          {canEditMeeting && (
            <Button variant="danger" aria-label="Delete meeting" title="Delete meeting" disabled={busy} onClick={async () => {
              if (await trash("meeting", meeting.id, meeting.title, "Its notes, decisions, action items and files go with it and come back when restored.")) router.push(`/w/${ws.workspace.id}/meetings`);
            }}><Trash2 size={14} /></Button>
          )}
        </div>
      </div>
      {cancelling && <CancelMeetingDialog meeting={meeting} onClose={() => setCancelling(false)} />}
      {google && meeting.sync_status !== "synced" && <div className="mb-4"><GoogleSyncNotice meeting={meeting} detail={sync} manages={reschedules} /></div>}
      {mine && meeting.status === "scheduled" && isWritable(ws) && (
        <div className="card mb-4 flex flex-wrap items-center gap-2 px-4 py-2.5">
          <p className="mr-auto text-[13px]">Your response: <strong className="capitalize">{mine.response}</strong></p>
          {(["accepted", "declined"] as const).filter((r) => r !== mine.response).map((r) => (
            <Button key={r} small variant={r === "accepted" ? "primary" : "secondary"} disabled={busy} onClick={() => void run((db) => mustAffect(db.from("meeting_participants").update({ response: r }).eq("meeting_id", meeting.id).eq("user_id", ws.userId).select("user_id")), "Response saved", { optimistic: { table: "attendance", id: attendanceId(mine), patch: { response: r } } })}>{r === "accepted" ? "Accept" : "Decline"}</Button>
          ))}
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_19rem] 2xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0 space-y-4">
          <Card title="Agenda">
            {meeting.description && <p className="mb-3 border-b border-line pb-3 text-[13px] whitespace-pre-wrap text-muted">{meeting.description}</p>}
            {meeting.agenda ? <p className="text-[13px] leading-6 break-words whitespace-pre-wrap">{meeting.agenda}</p> : <p className="text-[13px] text-faint">No agenda yet.</p>}
          </Card>
          <Notes meetingId={meeting.id} notes={notes} kind="minutes" canWrite={canWrite} canEditAll={canEditMeeting} />
          <Notes meetingId={meeting.id} notes={notes} kind="decision" canWrite={canWrite} canEditAll={canEditMeeting} />
          <ActionItems items={actions} meetingId={meeting.id} meetingProject={meeting.project_id} canAdd={canWrite} canEditAll={canEditMeeting} />
          <Files title="Meeting files" place={{ type: "meeting", id: meeting.id, projectId: meeting.project_id, canContribute: canWrite, canEditMeeting }} files={files} />
        </div>
        <aside className="min-w-0 space-y-4">
          <Card title="Details"><dl>
            <Row label="Project">{projectOf(meeting.project_id)?.name ?? "Whole workspace"}</Row>
            <Row label="Organizer"><Person name={nameOf(meeting.organizer_id)} empty="—" /></Row>
            <Row label="Date">{fmtDate(dateKey(meeting.starts_at, zone))}</Row>
            <Row label="Your time">{fmtTime(meeting.starts_at, zone)} – {fmtTime(meeting.ends_at, zone)}</Row>
            {meeting.timezone !== zone && <Row label="Meeting zone">{fmtTime(meeting.starts_at, meeting.timezone)} – {fmtTime(meeting.ends_at, meeting.timezone)} ({meeting.timezone})</Row>}
            <Row label="Duration">{durationLabel(minutesOf(meeting))}</Row>
            {google && <Row label="Repeats">{describeRule(meeting.series_rule)}{meeting.is_exception && meeting.series_id && <span className="block text-[11px] text-faint">This occurrence was changed on its own</span>}</Row>}
            <Row label="Link">{url ? <a className="break-all text-accent-text hover:underline" href={url} target="_blank" rel="noopener noreferrer">{url}</a> : <span className="text-faint">{google && meeting.status === "scheduled" ? "Not ready yet" : "—"}</span>}</Row>
          </dl></Card>
          <Card title={`Participants (${participants.length})`} flush
            actions={canEditMeeting && invitations.some((i) => i.status === "failed" || i.status === "queued") && <Button small onClick={() => void invite(meeting.id, "retry")}>{invitations.some((i) => i.status === "failed") ? "Retry email" : "Send now"}</Button>}>
            <ul className="divide-y divide-line">{participants.map((p) => {
              const email = invitations.find((i) => i.user_id === p.user_id);
              return (
                <li key={p.user_id} className="px-4 py-2 text-[13px]">
                  <div className="flex items-center justify-between gap-2"><Person name={nameOf(p.user_id)} /><Badge dot tone={p.response === "accepted" ? "success" : p.response === "declined" ? "danger" : "neutral"}>{p.response}</Badge></div>
                  {email && <EmailState email={email} />}
                </li>
              );
            })}</ul>
          </Card>
          {guests.length > 0 && <Card title={`Outside guests (${guests.length})`} flush><ul className="divide-y divide-line">{guests.map((g) => <li key={g} className="px-4 py-2 text-[13px] break-all">{g}</li>)}</ul></Card>}
          {!!sync?.skipped.length && <Card title="Not invited by email" flush><ul className="divide-y divide-line">{sync.skipped.map((s) => <li key={s.name} className="px-4 py-2 text-[13px]"><span className="break-all">{s.name}</span><span className="block text-[11px] text-faint">{blockReason(s.reason)}</span></li>)}</ul></Card>}
          {!canScheduleMeeting(ws) && !canWrite && !isClient(ws) && <p className="text-xs text-muted">Only the organizer, project managers and admins can change this meeting.</p>}
        </aside>
      </div>
    </>
  );
}
