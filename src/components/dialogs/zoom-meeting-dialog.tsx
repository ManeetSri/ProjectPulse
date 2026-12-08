"use client";
import { Video } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { MEETING_TYPES } from "@/lib/constants";
import { addDays, dateKey, fmtDate, fmtTime, safeZone, todayIn, zonedToUtc } from "@/lib/format";
import { DURATIONS, describeRule, durationLabel, minutesOf, ORDINALS, parseEmails, WEEKDAYS, type Rule } from "@/lib/meetings";
import { canp, canScheduleWorkspaceMeeting } from "@/lib/permissions";
import { supabase } from "@/lib/supabase/client";
import { timeZones } from "@/lib/timezones";
import type { Meeting, MeetingRequest, ZoomStatus } from "@/lib/types";
import { Modal, useModalGuard } from "../feedback";
import { useMeetSync } from "../meet-sync";
import { Badge, Button, Notice, Row, textLink } from "../ui";
import { must, useRun } from "../use-run";
import { canOpen, useLookups } from "../workspace-context";

type Scope = "this" | "series";
type Values = {
  title: string; project_id: string; meeting_type: string; description: string; agenda: string; date: string; start_time: string; duration: number; timezone: string;
  people: string[]; guests: string;
  freq: "none" | Rule["freq"]; interval: number; weekdays: number[]; monthly: "date" | "weekday"; monthday: number; ordinal: number; weekday: number;
  ends: "count" | "until"; count: number; until: string;
};

const isoWeekday = (date: string) => ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;

function recurrenceFields(rule: Rule | null | undefined, date: string): Pick<Values, "freq" | "interval" | "weekdays" | "monthly" | "monthday" | "ordinal" | "weekday" | "ends" | "count" | "until"> {
  return {
    freq: rule?.freq ?? "none", interval: rule?.interval ?? 1, weekdays: rule?.weekdays ?? [isoWeekday(date)],
    monthly: rule?.ordinal ? "weekday" : "date", monthday: rule?.monthday ?? Number(date.slice(8)),
    ordinal: rule?.ordinal ?? Math.min(Math.ceil(Number(date.slice(8)) / 7), 4), weekday: rule?.weekday ?? isoWeekday(date),
    ends: rule?.until ? "until" : "count", count: rule?.count ?? 6, until: rule?.until ?? addDays(date, 56),
  };
}

function ruleOf(v: Values): Rule | null {
  if (v.freq === "none") return null;
  return {
    freq: v.freq, interval: v.interval,
    ...(v.freq === "weekly" ? { weekdays: [...v.weekdays].sort((a, b) => a - b) } : {}),
    ...(v.freq === "monthly" ? (v.monthly === "date" ? { monthday: v.monthday } : { ordinal: v.ordinal, weekday: v.weekday }) : {}),
    ...(v.ends === "count" ? { count: v.count } : { until: v.until }),
  };
}

type Props = { meeting?: Meeting; projectId?: string; date?: string; request?: MeetingRequest; onClose: () => void };

/** Schedules or changes a Zoom meeting. A series first asks what is being changed, so nothing wider happens by accident. */
export function ZoomMeetingDialog(props: Props) {
  const { meeting, onClose } = props;
  const [scope, setScope] = useState<Scope | null>(meeting?.series_id ? null : "this");
  const [picked, setPicked] = useState<Scope>("this");
  if (!scope) {
    return (
      <Modal title="What do you want to change?" onClose={onClose}>
        <ScopeChoice value={picked} onChange={setPicked} verb="change"
          one={`Only the occurrence on ${fmtDate(dateKey(meeting!.starts_at, safeZone(meeting!.timezone)))}. The others stay as they are.`}
          all="Every occurrence that has not started. Cancelled occurrences stay cancelled. If you change the time or the pattern, earlier changes to single occurrences are replaced; past records are kept." />
        <div className="mt-4 flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={() => setScope(picked)}>Continue</Button></div>
      </Modal>
    );
  }
  return <Loader {...props} scope={scope} />;
}

export function ScopeChoice({ value, onChange, one, all, verb }: { value: Scope; onChange: (v: Scope) => void; one: string; all: string; verb: string }) {
  const option = (key: Scope, title: string, text: string) => (
    <label className={`flex cursor-pointer gap-2.5 rounded-lg border p-3 ${value === key ? "border-accent bg-accent-soft/40" : "border-line-strong hover:bg-hover"}`}>
      <input type="radio" name="scope" className="check mt-0.5" checked={value === key} onChange={() => onChange(key)} />
      <span><span className="block text-[13px] font-medium">{title}</span><span className="block text-xs text-muted">{text}</span></span>
    </label>
  );
  return <fieldset className="space-y-2"><legend className="sr-only">What to {verb}</legend>{option("this", "This occurrence", one)}{option("series", "The whole series", all)}</fieldset>;
}

/** Collects what the form starts with before showing it. */
function Loader({ meeting, projectId, date, request, scope, onClose }: Props & { scope: Scope }) {
  const { ws } = useLookups();
  const [initial, setInitial] = useState<Values | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void (async () => {
      const zone = safeZone(request?.timezone ?? meeting?.timezone ?? ws.profile.timezone);
      const me = meeting?.organizer_id ?? ws.userId;
      if (!meeting) {
        const day = request?.preferred_date ?? date ?? addDays(todayIn(zone), 1);
        const first = ws.projects.find((p) => canp(ws, p.id, "meeting.create"))?.id ?? "";
        setInitial({
          title: request?.title ?? "", project_id: request?.project_id ?? projectId ?? (canScheduleWorkspaceMeeting(ws) && ws.role !== "project_manager" ? "" : first),
          meeting_type: ws.role === "client" ? "client_discussion" : "general", description: request?.description ?? "", agenda: request?.agenda ?? "",
          date: day, start_time: request?.preferred_time.slice(0, 5) ?? "10:00", duration: request?.duration_minutes ?? 30, timezone: zone,
          people: request ? [...new Set([...request.suggested_ids, ...(request.requested_by ? [request.requested_by] : [])])].filter((id) => id !== me) : [], guests: "",
          ...recurrenceFields(null, day),
        });
        return;
      }
      const db = supabase();
      const [people, guests, series] = await Promise.all([
        db.from("meeting_participants").select("user_id").eq("meeting_id", meeting.id),
        db.from("meeting_guests").select("email").eq("meeting_id", meeting.id),
        meeting.series_id ? db.from("meeting_series").select("*").eq("id", meeting.series_id).maybeSingle() : null,
      ]);
      if (!live) return;
      if (people.error || guests.error || series?.error) { setFailed(true); return; }
      const whole = scope === "series" ? series?.data : null;
      const day = dateKey(meeting.starts_at, zone);
      setInitial({
        title: whole?.title ?? meeting.title, project_id: meeting.project_id ?? "", meeting_type: whole?.meeting_type ?? meeting.meeting_type,
        description: whole?.description ?? meeting.description, agenda: whole?.agenda ?? meeting.agenda,
        date: day, start_time: whole ? String(whole.start_time).slice(0, 5) : fmtTime(meeting.starts_at, zone), duration: whole?.duration_minutes ?? minutesOf(meeting), timezone: zone,
        people: (whole ? (whole.participant_ids as string[]) : (people.data ?? []).map((p) => p.user_id as string)).filter((id) => id !== me),
        guests: (whole ? (whole.guests as string[]) : (guests.data ?? []).map((g) => g.email as string)).join(", "),
        ...recurrenceFields(scope === "series" ? (series?.data?.rule as Rule) : null, day),
      });
    })();
    return () => { live = false; };
  }, [meeting, projectId, date, request, scope, ws]);
  if (!initial) {
    return <Modal title={meeting ? "Edit meeting" : "Schedule meeting"} onClose={onClose} wide>{failed ? <Notice tone="danger">The meeting&apos;s details could not be loaded. Close this and try again.</Notice> : <div className="skeleton h-64" role="status"><span className="sr-only">Loading…</span></div>}</Modal>;
  }
  return <Editor meeting={meeting} request={request} scope={scope} initial={initial} onClose={onClose} />;
}

/** Tells the surrounding dialog there is typed input, so closing it by accident asks first. */
function Unsaved({ dirty }: { dirty: boolean }) {
  const guard = useModalGuard();
  useEffect(() => { guard?.setDirty(dirty); }, [guard, dirty]);
  return null;
}

function Cancel() {
  const guard = useModalGuard();
  return <Button onClick={guard?.requestClose}>Cancel</Button>;
}

function Field({ label, children, help, wide }: { label: string; children: ReactNode; help?: ReactNode; wide?: boolean }) {
  return <div className={wide ? "sm:col-span-2" : ""}><label className="block text-xs font-medium"><span className="mb-1 block">{label}</span>{children}</label>{help && <p className="mt-1 text-xs text-muted">{help}</p>}</div>;
}

function Editor({ meeting, request, scope, initial, onClose }: { meeting?: Meeting; request?: MeetingRequest; scope: Scope; initial: Values; onClose: () => void }) {
  const { ws, nameOf, projectOf } = useLookups();
  const { run, busy } = useRun();
  const sync = useMeetSync();
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [step, setStep] = useState<"edit" | "confirm">("edit");
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState<ZoomStatus | null>(null);
  // One key for this form, so a double press cannot make two meetings.
  const [requestKey] = useState(() => crypto.randomUUID());
  useEffect(() => { void supabase().rpc("zoom_status").then(({ data }) => setZoom((data as ZoomStatus | null) ?? { state: "disconnected" } as ZoomStatus)); }, []);
  const set = <K extends keyof Values>(key: K, value: Values[K]) => setV((now) => ({ ...now, [key]: value }));

  const organizer = meeting?.organizer_id ?? ws.userId;
  const projects = ws.projects.filter((p) => canp(ws, p.id, "meeting.create") || p.id === meeting?.project_id);
  const project = ws.projects.find((p) => p.id === v.project_id);
  const eligible = ws.members.filter((m) => m.user_id !== organizer && (!project || canOpen(project, m)));
  const chosen = v.people.filter((id) => eligible.some((m) => m.user_id === id));
  const guests = parseEmails(v.guests);
  const repeats = !meeting || scope === "series";
  const rule = repeats ? ruleOf(v) : null;
  const connected = zoom?.state === "connected";
  const long = v.duration > 40;

  const problem = () => {
    if (v.title.trim().length < 2) return "Give the meeting a title.";
    if (!v.project_id && !canScheduleWorkspaceMeeting(ws)) return "Choose a project.";
    if (!v.date || !v.start_time) return "Choose a date and a start time.";
    if (!(v.duration >= 5 && v.duration <= 1440)) return "Choose a duration between 5 minutes and 24 hours.";
    if (scope !== "series" && zonedToUtc(v.date, v.start_time, v.timezone) <= new Date().toISOString()) return "Choose a time in the future.";
    const bad = guests.find((e) => !/^[^@\s]+@[^@\s]+\.[a-z0-9-]{2,}$/.test(e));
    if (bad) return `“${bad}” is not an email address.`;
    if (guests.length > 20) return "Invite up to 20 outside addresses.";
    if (rule?.freq === "weekly" && !rule.weekdays?.length) return "Choose at least one weekday.";
    if (rule?.count !== undefined && !(rule.count >= 2 && rule.count <= 100)) return "A series has 2 to 100 occurrences.";
    if (rule?.until !== undefined && rule.until <= v.date) return "The end date must be after the first meeting.";
    return "";
  };

  const submit = async () => {
    let saved = "";
    const ok = await run(async (db) => {
      saved = await must<string>(db.rpc("schedule_meeting", {
        p_meeting: meeting?.id ?? null, p_scope: scope, p_workspace: ws.workspace.id, p_participants: chosen, p_guests: guests, p_request_key: meeting ? null : requestKey,
        p_data: { title: v.title, project_id: v.project_id, meeting_type: v.meeting_type, description: v.description, agenda: v.agenda, date: v.date, start_time: v.start_time,
          duration_minutes: v.duration, timezone: v.timezone, recurrence: rule, request_id: request?.id ?? "" },
      }));
    });
    if (!ok) return;
    onClose();
    if (!meeting) router.push(`/w/${ws.workspace.id}/meetings/${saved}`);
    void sync(saved, meeting ? "updated" : "scheduled");
  };

  const identity = (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2">
      <Video size={16} className="text-accent-text" aria-hidden /><span className="text-[13px] font-medium">Zoom</span>
      {zoom && <Badge dot tone={connected ? "success" : "danger"}>{connected ? "Connected" : zoom.state === "reconnect_required" ? "Needs reconnecting" : "Not connected"}</Badge>}
      <span className="text-xs text-muted">The meeting is hosted by ProjectPulse&apos;s Zoom account; ProjectPulse emails the invitations.</span>
    </div>
  );

  const title = meeting ? (scope === "series" ? "Edit the series" : meeting.series_id ? "Edit this occurrence" : "Edit meeting") : request ? "Schedule the requested meeting" : "Schedule meeting";
  return (
    <Modal title={step === "confirm" ? "Check before sending" : title} onClose={onClose} wide>
      <Unsaved dirty={JSON.stringify(v) !== JSON.stringify(initial)} />
      <div className="space-y-4">
        {identity}
        {zoom && !connected && !meeting && <Notice tone="warning">Meetings cannot be scheduled until Zoom is connected.{zoom.can_manage ? <> <Link className={textLink} href={`/w/${ws.workspace.id}/settings?tab=zoom`}>Connect it in Settings</Link>.</> : " Ask the administrator who looks after the connection."}</Notice>}
        {step === "edit" ? (
          <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); const p = problem(); setError(p); if (!p) setStep("confirm"); }} noValidate>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Meeting title" wide><input data-autofocus className="control" maxLength={200} value={v.title} onChange={(e) => set("title", e.target.value)} /></Field>
              <Field label="Project">
                <select className="control" value={v.project_id} disabled={!!meeting || !!request} onChange={(e) => set("project_id", e.target.value)}>
                  {(canScheduleWorkspaceMeeting(ws) || (meeting && !meeting.project_id)) && <option value="">Whole workspace</option>}
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </Field>
              <Field label="Meeting type"><select className="control" value={v.meeting_type} onChange={(e) => set("meeting_type", e.target.value)}>{MEETING_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></Field>
              {scope !== "series" && <Field label="Date"><input type="date" className="control" value={v.date} onChange={(e) => { const d = e.target.value; setV((now) => ({ ...now, date: d, ...(d && now.freq === "none" ? { weekdays: [isoWeekday(d)], monthday: Number(d.slice(8)), weekday: isoWeekday(d), ordinal: Math.min(Math.ceil(Number(d.slice(8)) / 7), 4) } : {}) })); }} /></Field>}
              <Field label="Start time"><input type="time" className="control" value={v.start_time} onChange={(e) => set("start_time", e.target.value)} /></Field>
              <Field label="Duration"><select className="control" value={v.duration} onChange={(e) => set("duration", Number(e.target.value))}>{[...new Set([...DURATIONS, v.duration])].sort((a, b) => a - b).map((d) => <option key={d} value={d}>{durationLabel(d)}</option>)}</select></Field>
              <Field label="Time zone"><select className="control" value={v.timezone} onChange={(e) => set("timezone", e.target.value)}>{timeZones().map((z) => <option key={z.value} value={z.value}>{z.label}</option>)}</select></Field>
            </div>
            {repeats && (
              <fieldset className="space-y-3 rounded-lg border border-line p-3">
                <legend className="px-1 text-xs font-semibold">Recurrence</legend>
                <div className="flex flex-wrap items-end gap-3">
                  <Field label="Repeats"><select aria-label="Repeats" className="control !w-40" value={v.freq} onChange={(e) => set("freq", e.target.value as Values["freq"])}>
                    {!meeting && <option value="none">One time</option>}<option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></Field>
                  {v.freq !== "none" && <Field label={`Every how many ${v.freq === "daily" ? "days" : v.freq === "weekly" ? "weeks" : "months"}`}><input type="number" min={1} max={52} className="control !w-28" value={v.interval} onChange={(e) => set("interval", Math.max(1, Number(e.target.value) || 1))} /></Field>}
                </div>
                {v.freq === "weekly" && (
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Weekdays">
                    {WEEKDAYS.map((name, i) => (
                      <label key={name} className={`cursor-pointer rounded-md border px-2.5 py-1 text-xs ${v.weekdays.includes(i + 1) ? "border-accent bg-accent-soft font-medium" : "border-line-strong"}`}>
                        <input type="checkbox" className="sr-only" checked={v.weekdays.includes(i + 1)} onChange={(e) => set("weekdays", e.target.checked ? [...v.weekdays, i + 1] : v.weekdays.filter((d) => d !== i + 1))} />{name.slice(0, 3)}
                      </label>
                    ))}
                  </div>
                )}
                {v.freq === "monthly" && (
                  <div className="space-y-2 text-[13px]">
                    <label className="flex flex-wrap items-center gap-2"><input type="radio" className="check" checked={v.monthly === "date"} onChange={() => set("monthly", "date")} />On day
                      <input aria-label="Day of the month" type="number" min={1} max={31} className="control !w-20" value={v.monthday} onChange={(e) => set("monthday", Number(e.target.value))} />of the month</label>
                    <label className="flex flex-wrap items-center gap-2"><input type="radio" className="check" checked={v.monthly === "weekday"} onChange={() => set("monthly", "weekday")} />On the
                      <select aria-label="Which week" className="control !w-28" value={v.ordinal} onChange={(e) => set("ordinal", Number(e.target.value))}>{["1", "2", "3", "4", "-1"].map((k) => <option key={k} value={k}>{ORDINALS[k]}</option>)}</select>
                      <select aria-label="Weekday" className="control !w-36" value={v.weekday} onChange={(e) => set("weekday", Number(e.target.value))}>{WEEKDAYS.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}</select></label>
                    {v.monthly === "date" && v.monthday > 28 && <p className="text-xs text-muted">Months without that date are skipped.</p>}
                  </div>
                )}
                {v.freq !== "none" && (
                  <div className="flex flex-wrap items-center gap-3 text-[13px]">
                    <label className="flex items-center gap-2"><input type="radio" className="check" checked={v.ends === "count"} onChange={() => set("ends", "count")} />After
                      <input aria-label="Number of occurrences" type="number" min={2} max={100} className="control !w-20" value={v.count} onChange={(e) => set("count", Number(e.target.value))} />occurrences</label>
                    <label className="flex items-center gap-2"><input type="radio" className="check" checked={v.ends === "until"} onChange={() => set("ends", "until")} />On
                      <input aria-label="End date" type="date" className="control !w-40" value={v.until} onChange={(e) => set("until", e.target.value)} /></label>
                  </div>
                )}
              </fieldset>
            )}
            <div>
              <p id="attendees-label" className="mb-1 text-xs font-medium">Attendees from {project ? project.name : "the workspace"} ({chosen.length} chosen, you are included)</p>
              <ul aria-labelledby="attendees-label" className="max-h-40 divide-y divide-line overflow-y-auto rounded-md border border-line">
                {eligible.map((m) => <li key={m.user_id}><label className="flex cursor-pointer items-center gap-2.5 px-3 py-1.5 text-[13px] hover:bg-hover"><input type="checkbox" className="check" checked={chosen.includes(m.user_id)} onChange={(e) => set("people", e.target.checked ? [...chosen, m.user_id] : chosen.filter((x) => x !== m.user_id))} /><span className="min-w-0 flex-1 truncate">{m.name}</span><span className="truncate text-[11px] text-faint">{m.email}</span></label></li>)}
                {eligible.length === 0 && <li className="px-3 py-2 text-xs text-muted">Nobody else is on this project yet.</li>}
              </ul>
            </div>
            <Field label="Outside guests (email addresses)" wide help="They are emailed the invitation and Zoom link. They get no ProjectPulse account or access."><input className="control" placeholder="name@company.com, other@company.com" value={v.guests} onChange={(e) => set("guests", e.target.value)} /></Field>
            <Field label="Agenda" wide><textarea className="control" rows={3} maxLength={10000} value={v.agenda} onChange={(e) => set("agenda", e.target.value)} /></Field>
            <Field label="Description" wide><textarea className="control" rows={2} maxLength={5000} value={v.description} onChange={(e) => set("description", e.target.value)} /></Field>
            {error && <p role="alert" className="text-xs text-danger">{error}</p>}
            <div className="flex justify-end gap-2"><Cancel /><Button type="submit" variant="primary" disabled={!meeting && !!zoom && !connected}>Review</Button></div>
          </form>
        ) : (
          <div className="space-y-3">
            <dl>
              <Row label="Title">{v.title}</Row>
              <Row label="Project">{projectOf(v.project_id)?.name ?? "Whole workspace"}</Row>
              <Row label="When">{scope === "series" ? `${v.start_time}` : `${fmtDate(v.date)}, ${v.start_time}`} ({v.timezone})</Row>
              <Row label="Duration">{durationLabel(v.duration)}</Row>
              {repeats && <Row label="Repeats">{describeRule(rule)}</Row>}
              <Row label={`Attendees (${chosen.length + 1})`}>{[`${nameOf(organizer) ?? "You"} (organiser)`, ...chosen.map((id) => nameOf(id))].join(", ")}</Row>
              <Row label="Outside guests">{guests.join(", ") || "None"}</Row>
            </dl>
            {meeting?.series_id && <Notice tone="warning">{scope === "series" ? "This changes every occurrence that has not started." : "Only this occurrence changes."}</Notice>}
            {rule && !meeting && <p className="text-xs text-muted">The first meeting is the first matching day on or after {fmtDate(v.date)}. All occurrences share one Zoom link.</p>}
            {long && <Notice tone="warning">A free Zoom account ends meetings after 40 minutes. Unless the hosting account is upgraded, plan for that.</Notice>}
            <p className="text-xs text-muted">Invitations are emailed once Zoom has made the link. Addresses that have not been confirmed are left off and told inside ProjectPulse instead.</p>
            <div className="flex justify-end gap-2"><Button onClick={() => setStep("edit")}>Back</Button><Button variant="primary" disabled={busy || (!meeting && !connected)} onClick={() => void submit()}>{busy ? "Saving…" : meeting ? "Save and update Zoom" : "Schedule with Zoom"}</Button></div>
          </div>
        )}
      </div>
    </Modal>
  );
}
