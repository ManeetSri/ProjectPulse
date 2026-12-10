"use client";
import { Bug, Inbox, MessageSquare, SquareArrowOutUpRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { requestTargets } from "@/lib/boards";
import { useStored } from "@/lib/client-store";
import { optionOf, REQUEST_CATEGORIES, REQUEST_NOTE_REQUIRED, REQUEST_PRIORITIES, REQUEST_STATUSES, REQUEST_TRANSITIONS, REQUEST_TYPES, requestCategory } from "@/lib/constants";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { can, canManageSprints, canp, canReportBug, isClient, isWritable } from "@/lib/permissions";
import { requestSchema, sprintSchema } from "@/lib/schemas";
import type { Attachment, ClientRequest, RequestComment, RequestEvent } from "@/lib/types";
import { NewRequestButton } from "../dialogs/request-dialog";
import { DataTable, type Column } from "../data-table";
import { AssistButton } from "../ai/assist";
import { BugDialog } from "../dialogs/bug-dialog";
import { Modal } from "../feedback";
import { Form, useFormSeed } from "../form";
import { Files } from "./files";
import { ViewMenu } from "../view-menu";
import { Kanban } from "../kanban";
import { useLive } from "../live";
import { TimeAgo } from "../time-ago";
import { SearchInput, Select, Toolbar } from "../toolbar";
import { Avatar, Badge, Button, Card, Empty, Notice, Row, rowLink, Status, textLink } from "../ui";
import { must, useRun } from "../use-run";
import { useLookups } from "../workspace-context";

/** A client may not be able to see every colleague, so an unseen answerer is described, not named as gone. */
function useWho() {
  const { ws } = useLookups();
  return (id: string | null, otherwise = "Workspace team") => (id ? ws.members.find((m) => m.user_id === id)?.name ?? otherwise : null);
}

export function RequestDialog({ projectId, type: initialType = "feature", onClose }: { projectId?: string; type?: string; onClose: () => void }) {
  const { ws } = useLookups();
  const { run } = useRun();
  const router = useRouter();
  const projects = ws.projects.filter((p) => canp(ws, p.id, "client_request.create"));
  const form = useFormSeed({
    project_id: projectId ?? projects[0]?.id ?? "", type: initialType, priority: "normal", title: "", description: "",
    sprint_name: "", objective: "", start_date: "", end_date: "", items: "", justification: "",
  });
  const [bug, setBug] = useState(false);
  const sprint = form.values.type === "sprint";
  if (bug) return <BugDialog projectId={form.values.project_id} onClose={onClose} />;
  return (
    <Modal title="New request" onClose={onClose} wide>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {!sprint && <AssistButton feature="request_improve" label="Improve with AI" projectId={form.values.project_id} initial={{ idea: [form.values.title, form.values.description].filter(Boolean).join("\n\n") }}
          use={{ label: "Use this text", run: (o) => form.patch({ title: String(o.title ?? ""), description: String(o.description ?? "") }) }} />}
        {canReportBug(ws, form.values.project_id) && <Button small variant="ghost" onClick={() => setBug(true)}><Bug size={13} aria-hidden />Report a bug instead</Button>}
      </div>
      <Form key={form.key} schema={requestSchema} submitLabel="Send request" onCancel={onClose} defaults={form.defaults} onValues={form.onValues}
        fields={[
          { name: "project_id", label: "Project", type: "select", half: true, required: true, options: projects.map((p) => ({ value: p.id, label: p.name })) },
          { name: "type", label: "What is it about?", type: "select", half: true, options: REQUEST_TYPES },
          { name: "priority", label: "Priority", type: "select", half: true, options: REQUEST_PRIORITIES },
          { name: "title", label: "Title", required: true, placeholder: "A short summary", hidden: sprint },
          { name: "sprint_name", label: "Sprint name", half: true, required: true, hidden: !sprint },
          { name: "objective", label: "Objective", type: "textarea", rows: 2, required: true, hidden: !sprint },
          { name: "start_date", label: "Preferred start", type: "date", half: true, required: true, hidden: !sprint },
          { name: "end_date", label: "Preferred end", type: "date", half: true, required: true, hidden: !sprint },
          { name: "description", label: sprint ? "Description" : "Details", type: "textarea", rows: sprint ? 4 : 6, required: true, help: sprint ? undefined : "What you need, and why. The project manager answers here." },
          { name: "items", label: "Suggested items", type: "textarea", rows: 3, hidden: !sprint, placeholder: "One per line" },
          { name: "justification", label: "Business reason", type: "textarea", rows: 3, hidden: !sprint, help: "The team reviews the request and plans the sprint. Nothing starts by itself." },
        ]}
        onSubmit={async (v) => {
          let id = "";
          const asked = v.type === "sprint";
          const ok = await run(async (db) => {
            id = await must<string>(db.rpc("submit_client_request", {
              p_project: v.project_id, p_type: v.type, p_title: asked ? `Sprint request: ${v.sprint_name}` : v.title, p_description: v.description, p_priority: v.priority,
              p_details: asked ? { sprint_name: v.sprint_name, objective: v.objective, start_date: v.start_date, end_date: v.end_date, items: v.items, justification: v.justification } : {},
            }));
          }, "Request sent", { sound: "success" });
          if (!ok) return false;
          onClose();
          router.push(`/w/${ws.workspace.id}/requests/${id}`);
        }} />
    </Modal>
  );
}

export function RequestList({ rows }: { rows: ClientRequest[] }) {
  const { ws, projectOf } = useLookups();
  const who = useWho();
  const reviews = can(ws, "client_request.review");
  const router = useRouter();
  const [term, setTerm] = useState("");
  const [status, setStatus] = useState("");
  const [project, setProject] = useState("");
  const [category, setCategory] = useState("");
  const [priority, setPriority] = useState("");
  const [saved, choose] = useStored("pp-request-view");
  const view = saved === "table" ? "table" : "board";
  const [moving, setMoving] = useState<{ request: ClientRequest; to: string } | null>(null);
  const items = useLive("client_requests", rows);
  const q = term.trim().toLowerCase();
  const shown = items.filter((r) => (view === "board" || !status || r.status === status) && (!project || r.project_id === project) && (!category || requestCategory(r.type) === category)
    && (!priority || (r.priority ?? "normal") === priority) && `${r.title} ${r.description}`.toLowerCase().includes(q));
  const rank = (r: ClientRequest) => REQUEST_PRIORITIES.findIndex((o) => o.value === (r.priority ?? "normal"));
  const href = (r: ClientRequest) => `/w/${ws.workspace.id}/requests/${r.id}`;
  const name = (r: ClientRequest) => <div className="min-w-0"><Link className={rowLink} href={href(r)}>{r.title}</Link><p className="text-xs text-faint">{optionOf(REQUEST_TYPES, r.type).label}{projectOf(r.project_id) && ` · ${projectOf(r.project_id)!.name}`}</p></div>;
  const columns: Column<ClientRequest>[] = [
    { key: "title", header: "Request", sort: (r) => r.title.toLowerCase(), className: "w-full min-w-52", cell: name },
    { key: "status", header: "Status", sort: (r) => r.status, cell: (r) => <Status options={REQUEST_STATUSES} value={r.status} /> },
    { key: "priority", header: "Priority", from: "lg", sort: (r) => REQUEST_PRIORITIES.findIndex((o) => o.value === (r.priority ?? "normal")), cell: (r) => <Status options={REQUEST_PRIORITIES} value={r.priority ?? "normal"} /> },
    ...(reviews ? [{ key: "from", header: "Requested by", from: "lg" as const, cell: (r: ClientRequest) => <span className="whitespace-nowrap">{who(r.requested_by, "Former member")}</span> }] : []),
    { key: "reviewer", header: "Answered by", from: "xl", cell: (r) => <span className="whitespace-nowrap text-muted">{who(r.reviewer_id) ?? "—"}</span> },
    { key: "created", header: "Sent", from: "md", sort: (r) => r.created_at, cell: (r) => <span className="whitespace-nowrap">{fmtDate(r.created_at, ws.profile.timezone)}</span> },
    { key: "updated", header: "Updated", from: "2xl", sort: (r) => r.updated_at, cell: (r) => <span className="whitespace-nowrap text-muted"><TimeAgo value={r.updated_at} /></span> },
  ];
  return (
    <>
      <Toolbar end={<ViewMenu value={view} options={[["board", "Board"], ["table", "Table"]]} onChange={choose} />}>
        <SearchInput value={term} onChange={setTerm} placeholder="Search requests" />
        {view === "table" && <Select label="Status" value={status} onChange={setStatus} options={REQUEST_STATUSES} />}
        <Select label="Category" value={category} onChange={setCategory} options={REQUEST_CATEGORIES} />
        <Select label="Priority" value={priority} onChange={setPriority} options={REQUEST_PRIORITIES} />
        {ws.projects.length > 1 && <Select label="Project" value={project} onChange={setProject} options={ws.projects.map((p) => ({ value: p.id, label: p.name }))} />}
      </Toolbar>
      {view === "board" && rows.length === 0 && <div className="card mb-3"><Empty compact icon={Inbox} title="No requests yet" hint={reviews ? "Requests from clients appear here." : "Ask for a change, more people or a meeting. You can follow the answer here."} action={<NewRequestButton />} /></div>}
      {view === "board" ? (
        <Kanban id="request-board" label="Requests by status" items={shown} keyOf={(r) => r.id} columnOf={(r) => r.status} nameOf={(r) => r.title}
          columns={REQUEST_STATUSES.map((s) => ({ id: s.value, label: s.label, tone: s.tone }))}
          targets={(r) => requestTargets(ws, r)} onMove={(request, to) => setMoving({ request, to })}
          actions={(r) => [{ label: "Open request", icon: SquareArrowOutUpRight, onSelect: () => router.push(href(r)) }]}
          sort={(a, b) => rank(b) - rank(a) || b.created_at.localeCompare(a.created_at)}
          card={(r) => {
            const unfinished = canp(ws, r.project_id, "client_request.review") && r.status === "approved" && (["add_developer", "add_qa"].includes(r.type) ? "Approved. The person still has to be added." : r.type === "sprint" && !r.sprint_id ? "Approved. The sprint is not created yet." : "");
            return (
              <>
                <p className="truncate text-xs text-faint">{r.number ? <span className="font-mono">CR-{r.number}</span> : null}{projectOf(r.project_id) && ` · ${projectOf(r.project_id)!.name}`}</p>
                <Link draggable={false} href={href(r)} className="mt-1 block text-sm leading-snug font-medium break-words hover:text-accent-text pointer-coarse:relative pointer-coarse:-mt-2 pointer-coarse:-mb-3 pointer-coarse:py-3">{r.title}</Link>
                <p className="mt-1.5 text-xs text-muted">{optionOf(REQUEST_TYPES, r.type).label}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs"><Status options={REQUEST_PRIORITIES} value={r.priority ?? "normal"} /><span className="ml-auto text-faint">{fmtDate(r.created_at, ws.profile.timezone)}</span></div>
                {reviews && <p className="mt-1 truncate text-xs text-faint">From {who(r.requested_by, "Former member")}</p>}
                {unfinished && <p className="mt-1.5 text-xs text-warning">{unfinished}</p>}
              </>
            );
          }}
          hint={reviews ? "Move a card to answer the request. You can add a message to the client." : "The team moves a request along as they answer it."} />
      ) : (
      <DataTable label="Client requests" rows={shown} columns={columns} rowKey={(r) => r.id} href={href} initialSort={{ key: "created", desc: true }}
        card={(r) => <div className="space-y-1.5">{name(r)}<div className="flex flex-wrap items-center gap-2 text-xs text-faint"><Status options={REQUEST_STATUSES} value={r.status} />{fmtDate(r.created_at, ws.profile.timezone)}</div></div>}
        empty={<Empty icon={Inbox} title={rows.length ? "No request matches" : "No requests yet"} hint={rows.length ? undefined : reviews ? "Requests from clients appear here." : "Ask for a change, more people or a meeting. You can follow the answer here."} action={rows.length ? undefined : <NewRequestButton />} />} />
      )}
      {moving && <Answer request={moving.request} to={moving.to} onClose={() => setMoving(null)} />}
    </>
  );
}

const ACTION_LABEL: Record<string, string> = { under_review: "Start review", approved: "Approve", rejected: "Reject", completed: "Mark completed" };

function Answer({ request, to, onClose }: { request: ClientRequest; to: string; onClose: () => void }) {
  const { run, busy } = useRun();
  const [note, setNote] = useState("");
  const required = REQUEST_NOTE_REQUIRED.includes(to);
  return (
    <Modal title={`${ACTION_LABEL[to]}: ${request.title}`} onClose={onClose}>
      <label htmlFor="answer-note" className="mb-1 block text-xs font-medium">{to === "completed" ? "What was done" : "Message to the client"}{required ? <span aria-hidden className="ml-0.5 text-danger">*</span> : " (optional)"}</label>
      <textarea id="answer-note" data-autofocus className="control" rows={4} maxLength={5000} value={note} onChange={(e) => setNote(e.target.value)} />
      {to === "approved" && <p className="mt-2 text-xs text-muted">Approving records the decision. It changes nobody&apos;s access or the project; make those changes yourself.</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant={to === "rejected" ? "danger" : "primary"} disabled={busy || (required && !note.trim())}
          onClick={async () => { if (await run((db) => must(db.rpc("review_client_request", { p_request: request.id, p_status: to, p_note: note })), "Request updated", { optimistic: { table: "client_requests", id: request.id, patch: { status: to } } })) onClose(); }}>{ACTION_LABEL[to]}</Button>
      </div>
    </Modal>
  );
}

function Conversation({ request, comments, reviews }: { request: ClientRequest; comments: RequestComment[]; reviews: boolean }) {
  const { ws } = useLookups();
  const who = useWho();
  const { run, busy } = useRun();
  const [body, setBody] = useState("");
  const [internal, setInternal] = useState(false);
  return (
    <Card title={`Discussion (${comments.length})`} flush>
      {comments.length === 0 ? <Empty compact icon={MessageSquare} title="No messages yet" /> : (
        <ul className="divide-y divide-line">
          {comments.map((c) => {
            const name = who(c.author_id) ?? "Former member";
            return (
              <li key={c.id} className="flex gap-2.5 px-4 py-3">
                <Avatar name={name} />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2"><span className="text-sm font-medium">{name}</span><span className="text-xs text-faint"><TimeAgo value={c.created_at} title={fmtDateTime(c.created_at, ws.profile.timezone)} /></span>{c.internal && <Badge tone="warning">Internal note</Badge>}</p>
                  <p className="mt-1 text-sm break-words whitespace-pre-wrap">{c.body}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {isWritable(ws) && (
        <form className="space-y-2 border-t border-line p-4" onSubmit={async (e) => {
          e.preventDefault();
          const text = body.trim();
          if (!text) return;
          if (await run((db) => must(db.rpc("comment_client_request", { p_request: request.id, p_body: text, p_internal: reviews && internal })), "Message added")) setBody("");
        }}>
          <textarea aria-label="Your message" className="control" rows={3} maxLength={5000} placeholder="Write a message…" value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            {reviews ? <label className="flex items-center gap-2 text-xs"><input type="checkbox" className="check" checked={internal} onChange={(e) => setInternal(e.target.checked)} />Internal note, not shown to the client</label> : <span />}
            <Button type="submit" variant="primary" disabled={busy || !body.trim()}>Send</Button>
          </div>
        </form>
      )}
    </Card>
  );
}

function SprintFromRequest({ request, onClose }: { request: ClientRequest; onClose: () => void }) {
  const { run } = useRun();
  const d = request.details ?? {};
  return (
    <Modal title="Create the sprint" onClose={onClose}>
      <p className="mb-3 text-sm text-muted">A planned sprint is created and linked to this request. Add its tasks and start it from the project as usual.</p>
      <Form schema={sprintSchema} onCancel={onClose} submitLabel="Create planned sprint"
        defaults={{ name: d.sprint_name ?? "", goal: (d.objective ?? "").slice(0, 1000), start_date: d.start_date ?? "", end_date: d.end_date ?? "" }}
        fields={[
          { name: "name", label: "Sprint name", required: true },
          { name: "goal", label: "Sprint goal", type: "textarea" },
          { name: "start_date", label: "Start date", type: "date", half: true, required: true },
          { name: "end_date", label: "End date", type: "date", half: true, required: true },
        ]}
        onSubmit={async (v) => {
          if (await run((db) => must(db.rpc("create_sprint_from_request", { p_request: request.id, p_name: v.name, p_goal: v.goal, p_start: v.start_date, p_end: v.end_date })), "Sprint planned and the client told")) onClose();
        }} />
    </Modal>
  );
}

function History({ events }: { events: RequestEvent[] }) {
  const { ws } = useLookups();
  const who = useWho();
  if (!events.length) return null;
  return (
    <Card title="History" flush>
      <ol className="divide-y divide-line">
        {events.map((e) => (
          <li key={e.id} className="px-4 py-2.5 text-sm">
            <p className="flex flex-wrap items-center gap-2">
              <Status options={REQUEST_STATUSES} value={e.to_status} />
              <span className="text-xs text-muted">{who(e.changed_by) ?? "System"} · {fmtDateTime(e.created_at, ws.profile.timezone)}</span>
            </p>
            {e.note && <p className="mt-1 text-xs break-words whitespace-pre-wrap">{e.note}</p>}
          </li>
        ))}
      </ol>
    </Card>
  );
}

export function RequestDetail({ request, comments, history, files }: { request: ClientRequest; comments: RequestComment[]; history: RequestEvent[]; files: Attachment[] }) {
  const { ws, projectOf } = useLookups();
  const who = useWho();
  const [answering, setAnswering] = useState("");
  const [planning, setPlanning] = useState(false);
  const base = `/w/${ws.workspace.id}`;
  const reviews = canp(ws, request.project_id, "client_request.review");
  const next = reviews && isWritable(ws) ? REQUEST_TRANSITIONS[request.status] ?? [] : [];
  const project = projectOf(request.project_id);
  const staffing = request.status === "approved" && ["add_developer", "add_qa"].includes(request.type);
  const asked = request.type === "sprint" ? request.details ?? {} : null;
  const plannable = !!asked && request.status === "approved" && !request.sprint_id && reviews && canManageSprints(ws, request.project_id);
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
      <div className="min-w-0 space-y-4 xl:col-span-2">
        <Card title="Request"><p className="text-sm break-words whitespace-pre-wrap">{request.description}</p></Card>
        {asked && (
          <Card title="Requested sprint" actions={plannable && <Button small variant="primary" onClick={() => setPlanning(true)}>Create sprint</Button>}>
            <dl>
              <Row label="Name">{asked.sprint_name}</Row>
              <Row label="Dates">{fmtDate(asked.start_date)} to {fmtDate(asked.end_date)}</Row>
              <Row label="Sprint">{request.sprint_id ? (isClient(ws) ? "Planned by the team" : <Link className={textLink} href={`${base}/projects/${request.project_id}?tab=sprints`}>Planned: open sprints</Link>) : <span className="text-faint">Not planned yet</span>}</Row>
            </dl>
            {([["Objective", asked.objective], ["Suggested items", asked.items], ["Business reason", asked.justification]] as const).map(([title, body]) => body && (
              <section key={title} className="mt-3"><h3 className="mb-1 text-xs font-semibold text-muted">{title}</h3><p className="text-sm break-words whitespace-pre-wrap">{body}</p></section>
            ))}
          </Card>
        )}
        {request.response && <Card title="Answer"><p className="text-sm break-words whitespace-pre-wrap">{request.response}</p></Card>}
        {request.resolution && <Card title="Resolution"><p className="text-sm break-words whitespace-pre-wrap">{request.resolution}</p></Card>}
        {staffing && reviews && project && <Notice tone="warning">Approved, but nobody has been added by approving. <Link className={textLink} href={`${base}/projects/${project.id}?tab=members`}>Add the person on the project&apos;s Team tab</Link>.</Notice>}
        <Files title="Attachments" place={{ type: "request", id: request.id, projectId: request.project_id }} files={files} />
        <Conversation request={request} comments={comments} reviews={reviews} />
        <History events={history} />
      </div>
      <div className="min-w-0 space-y-4">
        <Card title="Details"><dl>
          <Row label="Status"><Status options={REQUEST_STATUSES} value={request.status} /></Row>
          {request.number && <Row label="Request">CR-{request.number}</Row>}
          <Row label="Category">{optionOf(REQUEST_CATEGORIES, requestCategory(request.type)).label}</Row>
          <Row label="Type">{optionOf(REQUEST_TYPES, request.type).label}</Row>
          <Row label="Priority"><Status options={REQUEST_PRIORITIES} value={request.priority ?? "normal"} /></Row>
          <Row label="Project">{project ? <Link className={textLink} href={`${base}/projects/${project.id}`}>{project.name}</Link> : "—"}</Row>
          <Row label="Requested by">{who(request.requested_by, "Former member") ?? "Former member"}</Row>
          <Row label="Sent">{fmtDateTime(request.created_at, ws.profile.timezone)}</Row>
          <Row label="Reviewer">{who(request.reviewer_id) ?? <span className="text-faint">Not yet</span>}</Row>
          {request.decided_at && <Row label="Decided">{fmtDateTime(request.decided_at, ws.profile.timezone)}</Row>}
          {request.completed_at && <Row label="Completed">{fmtDateTime(request.completed_at, ws.profile.timezone)}</Row>}
        </dl></Card>
        {next.length > 0 && (
          <Card title="Review">
            <div className="flex flex-wrap gap-2">
              {next.map((to) => <Button key={to} variant={to === "approved" || to === "completed" ? "primary" : to === "rejected" ? "danger" : "secondary"} onClick={() => setAnswering(to)}>{ACTION_LABEL[to]}</Button>)}
            </div>
          </Card>
        )}
      </div>
      {answering && <Answer request={request} to={answering} onClose={() => setAnswering("")} />}
      {planning && <SprintFromRequest request={request} onClose={() => setPlanning(false)} />}
    </div>
  );
}
