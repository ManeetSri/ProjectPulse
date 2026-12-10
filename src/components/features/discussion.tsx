"use client";
import { TimeAgo } from "../time-ago";
import clsx from "clsx";
import { History, MessageSquare, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { fmtDateTime } from "@/lib/format";
import { canManageProject, canp, isClient, isWritable } from "@/lib/permissions";
import type { Activity, Comment, StatusEvent } from "@/lib/types";
import { useLive } from "../live";
import { Avatar, Badge, Button, Empty, IconButton } from "../ui";
import { must, useRun } from "../use-run";
import { useTrash } from "../use-trash";
import { useLookups } from "../workspace-context";

type Kind = "task" | "bug";
type Target = { kind: Kind; entityId: string; projectId: string; shared?: boolean };

export function Comments({ target, comments: source, mentionable }: { target: Target; comments: Comment[]; mentionable: { user_id: string; name: string }[] }) {
  const { ws, nameOf } = useLookups();
  const table = `${target.kind}_comments`;
  const comments = useLive(table, source, (c) => (c as Comment & Record<string, unknown>)[`${target.kind}_id`] === target.entityId);
  const { run, busy } = useRun();
  const { trash } = useTrash();
  const [body, setBody] = useState("");
  const [mentions, setMentions] = useState<string[]>([]);
  const client = isClient(ws);
  const hasVisibility = target.kind === "bug" && !client;
  const [internal, setInternal] = useState(true);
  // On a task the client can see, a manager may address one comment to them.
  const mayWriteClient = target.kind === "task" && !!target.shared && canp(ws, target.projectId, "task.update_any");
  const [toClient, setToClient] = useState(false);

  const submit = async () => {
    const text = body.trim();
    if (!text) return;
    if (mayWriteClient && toClient) {
      if (await run((db) => must(db.rpc("comment_shared_task", { p_task: target.entityId, p_body: text })), "Sent to the client", { sound: "success" })) { setBody(""); setToClient(false); }
      return;
    }
    const row: Record<string, unknown> = { [`${target.kind}_id`]: target.entityId, body: text, mentions: mentions.filter((id) => text.includes(`@${nameOf(id)}`)) };
    if (target.kind === "bug") row.is_internal = client ? false : internal;
    // Shown and cleared straight away; the words come back if the comment is not saved.
    const draft = { body, mentions };
    const id = `pending-${Date.now()}`;
    setBody("");
    setMentions([]);
    const ok = await run((db) => must(db.from(table).insert(row).select("id")), "Comment added", {
      optimistic: { table, id, insert: { ...row, id, author_id: ws.userId, created_at: new Date().toISOString(), pending: true } },
      sound: "success",
    });
    if (!ok) { setBody((now) => now || draft.body); setMentions((now) => (now.length ? now : draft.mentions)); }
  };

  return (
    <div>
      {comments.length === 0 ? <Empty compact icon={MessageSquare} title="No comments yet" /> : (
        <ul className="divide-y divide-line">
          {comments.map((c) => {
            const name = nameOf(c.author_id) ?? "System";
            return (
              <li key={c.id} className={clsx("flex gap-2.5 px-4 py-3", c.id.startsWith("pending-") && "opacity-60")}>
                <Avatar name={name} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium">{name}</span>
                    <span className="text-xs text-faint">{c.id.startsWith("pending-") ? "Sending…" : <TimeAgo value={c.created_at} title={fmtDateTime(c.created_at, ws.profile.timezone)} />}</span>
                    {c.kind === "resolution" && <Badge tone="success">Resolution note</Badge>}
                    {c.client_visible && <Badge tone="info">Shared with client</Badge>}
                    {hasVisibility && <Badge tone={c.is_internal ? "warning" : "info"}>{c.is_internal ? "Internal" : "Visible to client"}</Badge>}
                    {isWritable(ws) && !c.id.startsWith("pending-") && (c.author_id === ws.userId || canManageProject(ws, target.projectId)) && (
                      <IconButton label="Delete comment" danger className="ml-auto !size-6" onClick={() => void trash(`${target.kind}_comment`, c.id, "this comment")}><Trash2 size={13} /></IconButton>
                    )}
                  </div>
                  <p className="mt-0.5 text-sm break-words whitespace-pre-wrap">{c.body}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {isWritable(ws) && (
        <form className="border-t border-line p-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <textarea aria-label="Write a comment" className="control" rows={3} maxLength={10000} placeholder="Add a comment or technical note…" value={body} onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit(); } }} />
          <div className="mt-2 flex flex-wrap items-center gap-2.5">
            {mentionable.length > 0 && (
              <select aria-label="Mention someone" className="control !w-auto" value="" onChange={(e) => {
                const person = mentionable.find((m) => m.user_id === e.target.value);
                if (!person) return;
                setMentions((m) => [...new Set([...m, person.user_id])]);
                setBody((b) => `${b}${b && !b.endsWith(" ") ? " " : ""}@${person.name} `);
              }}>
                <option value="">@ Mention…</option>
                {mentionable.filter((m) => m.user_id !== ws.userId).map((m) => <option key={m.user_id} value={m.user_id}>{m.name}</option>)}
              </select>
            )}
            {hasVisibility && (
              <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" className="check" checked={internal} onChange={(e) => setInternal(e.target.checked)} />Internal (hidden from clients)</label>
            )}
            {mayWriteClient && (
              <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" className="check" checked={toClient} onChange={(e) => setToClient(e.target.checked)} />Send to the client</label>
            )}
            <Button type="submit" variant="primary" small className="ml-auto" disabled={busy || !body.trim()}>{toClient ? "Send to client" : "Comment"}</Button>
          </div>
        </form>
      )}
    </div>
  );
}

const PLACE: Record<string, string> = { task: "tasks", bug: "bugs", meeting: "meetings", sprint: "sprints", project: "projects" };

export function ActivityList({ items, empty = "No activity yet", showEntity = true }: { items: Activity[]; empty?: string; showEntity?: boolean }) {
  const { ws, nameOf, projectOf } = useLookups();
  if (items.length === 0) return <Empty compact icon={History} title={empty} />;
  const team = !isClient(ws);
  return (
    <ol className="px-4 py-3">
      {items.map((a, i) => {
        const name = nameOf(a.actor_id) ?? "System";
        const place = PLACE[a.entity_type];
        const href = showEntity && place && a.entity_id && (team || a.entity_type !== "task") ? `/w/${ws.workspace.id}/${place}/${a.entity_id}` : null;
        const project = projectOf(a.project_id)?.name;
        return (
          <li key={a.id} className="relative flex gap-2.5 pb-3.5 last:pb-0">
            {i < items.length - 1 && <span aria-hidden className="absolute top-6 bottom-0.5 left-[11px] w-px bg-line" />}
            <Avatar name={name} size={22} />
            <div className="min-w-0 flex-1 text-sm">
              <p className="break-words"><span className="font-medium">{name}</span> <span className="text-muted">{a.summary}</span></p>
              <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-faint">
                <TimeAgo value={a.created_at} title={fmtDateTime(a.created_at, ws.profile.timezone)} />
                {project && <span>· {project}</span>}
                {href && <Link href={href} scroll={false} className="font-medium text-accent-text hover:underline pointer-coarse:inline-block pointer-coarse:relative pointer-coarse:-my-3 pointer-coarse:py-3">Open {a.entity_type}</Link>}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function StatusTimeline({ events, labels }: { events: StatusEvent[]; labels: { value: string; label: string }[] }) {
  const { ws, nameOf } = useLookups();
  const label = (v: string) => labels.find((l) => l.value === v)?.label ?? v;
  if (!events.length) return <Empty compact icon={History} title="No status changes recorded" />;
  return (
    <ol className="mx-5 my-3.5 space-y-3 border-l border-line pl-4">
      {events.map((e) => (
        <li key={e.id} className="relative text-sm">
          <span aria-hidden className="absolute top-1.5 -left-[20.5px] size-2 rounded-full border-2 border-surface bg-faint" />
          <p className="font-medium">{e.from_status ? `${label(e.from_status)} → ${label(e.to_status)}` : `Created as ${label(e.to_status)}`}</p>
          <p className="text-xs text-faint">{nameOf(e.changed_by) ?? "System"} · {fmtDateTime(e.created_at, ws.profile.timezone)}</p>
        </li>
      ))}
    </ol>
  );
}
