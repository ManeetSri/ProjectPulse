"use client";
import { Inbox, MessageSquare, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { optionOf, REQUEST_NOTE_REQUIRED, REQUEST_STATUSES, REQUEST_TRANSITIONS, REQUEST_TYPES } from "@/lib/constants";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { can, canAny, canp, isWritable } from "@/lib/permissions";
import { requestSchema } from "@/lib/schemas";
import type { ClientRequest, RequestComment } from "@/lib/types";
import { DataTable, type Column } from "../data-table";
import { Modal } from "../feedback";
import { Form } from "../form";
import { TimeAgo } from "../time-ago";
import { SearchInput, Select, Toolbar } from "../toolbar";
import { Avatar, Badge, Button, Card, Empty, Notice, Row, rowLink, Status, textLink } from "../ui";
import { must, useRun } from "../use-run";
import { DialogButton, useLookups } from "../workspace-context";

/** A client may not be able to see every colleague, so an unseen answerer is described, not named as gone. */
function useWho() {
  const { ws } = useLookups();
  return (id: string | null, otherwise = "Workspace team") => (id ? ws.members.find((m) => m.user_id === id)?.name ?? otherwise : null);
}

export function RequestDialog({ projectId, onClose }: { projectId?: string; onClose: () => void }) {
  const { ws } = useLookups();
  const { run } = useRun();
  const router = useRouter();
  const projects = ws.projects.filter((p) => canp(ws, p.id, "client_request.create"));
  return (
    <Modal title="New request" onClose={onClose} wide>
      <Form schema={requestSchema} submitLabel="Send request" onCancel={onClose}
        defaults={{ project_id: projectId ?? projects[0]?.id ?? "", type: "feature", title: "", description: "" }}
        fields={[
          { name: "project_id", label: "Project", type: "select", half: true, required: true, options: projects.map((p) => ({ value: p.id, label: p.name })) },
          { name: "type", label: "What is it about?", type: "select", half: true, options: REQUEST_TYPES },
          { name: "title", label: "Title", required: true, placeholder: "A short summary" },
          { name: "description", label: "Details", type: "textarea", rows: 6, required: true, help: "What you need, and why. The project manager answers here." },
        ]}
        onSubmit={async (v) => {
          let id = "";
          const ok = await run(async (db) => {
            id = await must<string>(db.rpc("submit_client_request", { p_project: v.project_id, p_type: v.type, p_title: v.title, p_description: v.description }));
          }, "Request sent", { sound: "success" });
          if (!ok) return false;
          onClose();
          router.push(`/w/${ws.workspace.id}/requests/${id}`);
        }} />
    </Modal>
  );
}

export function NewRequestButton({ projectId, small }: { projectId?: string; small?: boolean }) {
  const { ws } = useLookups();
  const allowed = isWritable(ws) && (projectId ? canp(ws, projectId, "client_request.create") : canAny(ws, "client_request.create"));
  if (!allowed) return null;
  return <DialogButton variant="primary" small={small} label={<><Plus size={15} />New request</>} dialog={(close) => <RequestDialog projectId={projectId} onClose={close} />} />;
}

export function RequestList({ rows }: { rows: ClientRequest[] }) {
  const { ws, projectOf } = useLookups();
  const who = useWho();
  const reviews = can(ws, "client_request.review");
  const [term, setTerm] = useState("");
  const [status, setStatus] = useState("");
  const [project, setProject] = useState("");
  const q = term.trim().toLowerCase();
  const shown = rows.filter((r) => (!status || r.status === status) && (!project || r.project_id === project) && `${r.title} ${r.description}`.toLowerCase().includes(q));
  const href = (r: ClientRequest) => `/w/${ws.workspace.id}/requests/${r.id}`;
  const name = (r: ClientRequest) => <div className="min-w-0"><Link className={rowLink} href={href(r)}>{r.title}</Link><p className="text-[11px] text-faint">{optionOf(REQUEST_TYPES, r.type).label}{projectOf(r.project_id) && ` · ${projectOf(r.project_id)!.name}`}</p></div>;
  const columns: Column<ClientRequest>[] = [
    { key: "title", header: "Request", sort: (r) => r.title.toLowerCase(), className: "w-full min-w-52", cell: name },
    { key: "status", header: "Status", sort: (r) => r.status, cell: (r) => <Status options={REQUEST_STATUSES} value={r.status} /> },
    ...(reviews ? [{ key: "from", header: "Requested by", from: "lg" as const, cell: (r: ClientRequest) => <span className="whitespace-nowrap">{who(r.requested_by, "Former member")}</span> }] : []),
    { key: "reviewer", header: "Answered by", from: "xl", cell: (r) => <span className="whitespace-nowrap text-muted">{who(r.reviewer_id) ?? "—"}</span> },
    { key: "created", header: "Sent", from: "md", sort: (r) => r.created_at, cell: (r) => <span className="whitespace-nowrap">{fmtDate(r.created_at, ws.profile.timezone)}</span> },
    { key: "updated", header: "Updated", from: "2xl", sort: (r) => r.updated_at, cell: (r) => <span className="whitespace-nowrap text-muted"><TimeAgo value={r.updated_at} /></span> },
  ];
  return (
    <>
      <Toolbar>
        <SearchInput value={term} onChange={setTerm} placeholder="Search requests" />
        <Select label="Status" value={status} onChange={setStatus} options={REQUEST_STATUSES} />
        {ws.projects.length > 1 && <Select label="Project" value={project} onChange={setProject} options={ws.projects.map((p) => ({ value: p.id, label: p.name }))} />}
      </Toolbar>
      <DataTable label="Client requests" rows={shown} columns={columns} rowKey={(r) => r.id} href={href} initialSort={{ key: "created", desc: true }}
        card={(r) => <div className="space-y-1.5">{name(r)}<div className="flex flex-wrap items-center gap-2 text-[11px] text-faint"><Status options={REQUEST_STATUSES} value={r.status} />{fmtDate(r.created_at, ws.profile.timezone)}</div></div>}
        empty={<Empty icon={Inbox} title={rows.length ? "No request matches" : "No requests yet"} hint={rows.length ? undefined : reviews ? "Requests from clients appear here." : "Ask for a change, more people or a meeting. You can follow the answer here."} action={rows.length ? undefined : <NewRequestButton />} />} />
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
          onClick={async () => { if (await run((db) => must(db.rpc("review_client_request", { p_request: request.id, p_status: to, p_note: note })), "Request updated")) onClose(); }}>{ACTION_LABEL[to]}</Button>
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
                  <p className="flex flex-wrap items-center gap-2"><span className="text-[13px] font-medium">{name}</span><span className="text-[11px] text-faint"><TimeAgo value={c.created_at} title={fmtDateTime(c.created_at, ws.profile.timezone)} /></span>{c.internal && <Badge tone="warning">Internal note</Badge>}</p>
                  <p className="mt-1 text-[13px] break-words whitespace-pre-wrap">{c.body}</p>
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

export function RequestDetail({ request, comments }: { request: ClientRequest; comments: RequestComment[] }) {
  const { ws, projectOf } = useLookups();
  const who = useWho();
  const [answering, setAnswering] = useState("");
  const base = `/w/${ws.workspace.id}`;
  const reviews = canp(ws, request.project_id, "client_request.review");
  const next = reviews && isWritable(ws) ? REQUEST_TRANSITIONS[request.status] ?? [] : [];
  const project = projectOf(request.project_id);
  const staffing = request.status === "approved" && ["add_developer", "add_qa"].includes(request.type);
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
      <div className="min-w-0 space-y-4 xl:col-span-2">
        <Card title="Request"><p className="text-[13px] break-words whitespace-pre-wrap">{request.description}</p></Card>
        {request.response && <Card title="Answer"><p className="text-[13px] break-words whitespace-pre-wrap">{request.response}</p></Card>}
        {request.resolution && <Card title="Resolution"><p className="text-[13px] break-words whitespace-pre-wrap">{request.resolution}</p></Card>}
        {staffing && reviews && project && <Notice tone="warning">Approved, but nobody has been added by approving. <Link className={textLink} href={`${base}/projects/${project.id}?tab=members`}>Add the person on the project&apos;s Team tab</Link>.</Notice>}
        <Conversation request={request} comments={comments} reviews={reviews} />
      </div>
      <div className="order-first min-w-0 space-y-4 xl:order-none">
        <Card title="Details"><dl>
          <Row label="Status"><Status options={REQUEST_STATUSES} value={request.status} /></Row>
          <Row label="Type">{optionOf(REQUEST_TYPES, request.type).label}</Row>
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
    </div>
  );
}

/** A short list for dashboards. */
export function RequestLines({ rows, empty }: { rows: ClientRequest[]; empty: string }) {
  const { ws, projectOf } = useLookups();
  if (!rows.length) return <Empty compact icon={Inbox} title={empty} action={<NewRequestButton small />} />;
  return (
    <ul className="divide-y divide-line">
      {rows.map((r) => (
        <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-hover">
          <div className="min-w-0"><Link href={`/w/${ws.workspace.id}/requests/${r.id}`} className="block truncate text-[13px] font-medium hover:text-accent-text">{r.title}</Link>
            <p className="truncate text-[11px] text-faint">{optionOf(REQUEST_TYPES, r.type).label}{projectOf(r.project_id) && ` · ${projectOf(r.project_id)!.name}`} · {fmtDate(r.created_at, ws.profile.timezone)}</p></div>
          <Status options={REQUEST_STATUSES} value={r.status} />
        </li>
      ))}
    </ul>
  );
}
