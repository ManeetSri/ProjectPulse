"use client";
/** A task as a client sees it: nothing internal, only what was shared, and their say on finished work. */
import { MessageSquare, ThumbsUp } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { canp, isClient, isWritable } from "@/lib/permissions";
import { supabase } from "@/lib/supabase/client";
import type { Attachment, SharedTask, WorkReview } from "@/lib/types";
import { Avatar, Badge, Button, Card, Empty, Level, Row, Status, textLink } from "../ui";
import { must, useRun } from "../use-run";
import { useLookups } from "../workspace-context";
import { Files } from "./files";

const VERDICT = { accepted: { label: "Accepted", tone: "success" }, changes_requested: { label: "Changes requested", tone: "warning" } } as const;
const verdict = (v: WorkReview["verdict"]) => <Badge tone={VERDICT[v].tone} dot>{VERDICT[v].label}</Badge>;

function Review({ task }: { task: SharedTask }) {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const [comment, setComment] = useState("");
  const mine = isWritable(ws) && canp(ws, task.project_id, "work.review");
  if (!task.reviews.length && !(mine && task.status === "done")) return null;
  const send = async (v: WorkReview["verdict"]) => {
    if (await run((db) => must(db.rpc("submit_work_review", { p_task: task.id, p_verdict: v, p_comment: comment })), "Your review was sent")) setComment("");
  };
  return (
    <Card title="Review of the finished work" flush>
      {task.reviews.length > 0 && (
        <ul className="divide-y divide-line">
          {task.reviews.map((r) => (
            <li key={r.id} className="px-4 py-2.5 text-[13px]">
              <p className="flex flex-wrap items-center gap-2">{verdict(r.verdict)}<span className="text-xs text-muted">{r.reviewer} · {fmtDateTime(r.created_at, ws.profile.timezone)}</span></p>
              {r.comment && <p className="mt-1 break-words whitespace-pre-wrap">{r.comment}</p>}
            </li>
          ))}
        </ul>
      )}
      {mine && task.status === "done" && (
        <div className="space-y-2 border-t border-line p-4">
          <label className="block text-xs font-medium">Your feedback<textarea className="control mt-1 font-normal" rows={3} maxLength={4000} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Required if something should change" /></label>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={busy} onClick={() => void send("accepted")}><ThumbsUp size={14} aria-hidden />Accept</Button>
            <Button disabled={busy || !comment.trim()} onClick={() => void send("changes_requested")}>Ask for changes</Button>
          </div>
          <p className="text-xs text-muted">The team is told. Nothing on the project changes by itself.</p>
        </div>
      )}
    </Card>
  );
}

export function SharedTaskView({ task, files }: { task: SharedTask; files: Attachment[] }) {
  const { ws, flow, projectOf } = useLookups();
  const { run, busy } = useRun();
  const [body, setBody] = useState("");
  const f = flow(task.project_id);
  const client = isClient(ws);
  // The team writes to the client from the task itself; here they only read.
  const writes = isWritable(ws) && client && canp(ws, task.project_id, "comments.create");
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
      <div className="min-w-0 space-y-4 xl:col-span-2">
        <Review task={task} />
        <Card title={`Discussion (${task.comments.length})`} flush>
          {task.comments.length === 0 ? <Empty compact icon={MessageSquare} title="No messages yet" /> : (
            <ul className="divide-y divide-line">
              {task.comments.map((c) => (
                <li key={c.id} className="flex gap-2.5 px-4 py-3">
                  <Avatar name={c.author} />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2"><span className="text-[13px] font-medium">{c.mine ? "You" : c.author}</span><span className="text-[11px] text-faint">{fmtDateTime(c.created_at, ws.profile.timezone)}</span></p>
                    <p className="mt-1 text-[13px] break-words whitespace-pre-wrap">{c.body}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {writes && (
            <form className="space-y-2 border-t border-line p-4" onSubmit={async (e) => {
              e.preventDefault();
              if (body.trim() && await run((db) => must(db.rpc("comment_shared_task", { p_task: task.id, p_body: body.trim() })), "Message sent")) setBody("");
            }}>
              <textarea aria-label="Your message" className="control" rows={3} maxLength={5000} placeholder="Ask a question or add a comment…" value={body} onChange={(e) => setBody(e.target.value)} />
              <div className="text-right"><Button type="submit" variant="primary" disabled={busy || !body.trim()}>Send</Button></div>
            </form>
          )}
        </Card>
        {files.length > 0 && <Files title="Shared files" place={{ type: "task", id: task.id, projectId: task.project_id }} files={files} />}
      </div>
      <div className="order-first min-w-0 xl:order-none">
        <Card title="Details"><dl>
          <Row label="Status"><Status options={f.taskStatuses} value={task.status} /></Row>
          <Row label="Priority"><Level options={f.taskPriorities} value={task.priority} /></Row>
          <Row label="Project"><Link className={textLink} href={`/w/${ws.workspace.id}/projects/${task.project_id}`}>{projectOf(task.project_id)?.name ?? "Project"}</Link></Row>
          <Row label="Sprint">{task.sprint ?? "—"}</Row>
          <Row label="Due">{fmtDate(task.due_date)}</Row>
          <Row label="Completed">{task.completed_at ? fmtDate(task.completed_at, ws.profile.timezone) : "—"}</Row>
        </dl></Card>
      </div>
    </div>
  );
}

/** On the team's own task page: what the client has said about the work. */
export function ClientReviews({ taskId }: { taskId: string }) {
  const { ws, nameOf } = useLookups();
  const [reviews, setReviews] = useState<WorkReview[]>([]);
  useEffect(() => {
    void supabase().from("work_reviews").select("id, reviewer_id, verdict, comment, created_at").eq("task_id", taskId).order("created_at", { ascending: false }).limit(10)
      .then(({ data }) => setReviews((data ?? []) as WorkReview[]));
  }, [taskId]);
  return (
    <Card title="Client view" flush actions={<Link className={textLink} href={`/w/${ws.workspace.id}/shared/${taskId}`}>See what the client sees</Link>}>
      {reviews.length === 0 ? <p className="px-4 py-3 text-xs text-muted">The client has not reviewed this yet. Only comments you send to them appear on their side.</p> : (
        <ul className="divide-y divide-line">
          {reviews.map((r) => (
            <li key={r.id} className="px-4 py-2.5 text-[13px]">
              <p className="flex flex-wrap items-center gap-2">{verdict(r.verdict)}<span className="text-xs text-muted">{nameOf(r.reviewer_id) ?? "Client"} · {fmtDateTime(r.created_at, ws.profile.timezone)}</span></p>
              {r.comment && <p className="mt-1 break-words whitespace-pre-wrap">{r.comment}</p>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
