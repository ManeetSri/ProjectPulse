"use client";
import { Paperclip, Trash2, Upload, X } from "lucide-react";
import { useRef, useState } from "react";
import { ATTACHMENT_MAX_BYTES } from "@/lib/constants";
import { fmtBytes, fmtDateTime, timeAgo } from "@/lib/format";
import { canManageProject, isClient, isWritable } from "@/lib/permissions";
import type { Activity, Attachment, Comment, StatusEvent } from "@/lib/types";
import { useFeedback } from "../feedback";
import { Avatar, Badge, Button, Card, Empty } from "../ui";
import { must, mustAffect, useRun } from "../use-run";
import { useLookups, useWorkspace } from "../workspace-context";

type Kind = "task" | "bug";
type Target = { kind: Kind; entityId: string; projectId: string };

export function Comments({ target, comments, mentionable }: { target: Target; comments: Comment[]; mentionable: { user_id: string; name: string }[] }) {
  const { ws, nameOf } = useLookups();
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  const [body, setBody] = useState("");
  const [mentions, setMentions] = useState<string[]>([]);
  const client = isClient(ws);
  const hasVisibility = target.kind === "bug" && !client;
  const [internal, setInternal] = useState(true);
  const table = `${target.kind}_comments`;

  const submit = async () => {
    const text = body.trim();
    if (!text) return;
    const row: Record<string, unknown> = { [`${target.kind}_id`]: target.entityId, body: text, mentions: mentions.filter((id) => text.includes(`@${nameOf(id)}`)) };
    if (target.kind === "bug") row.is_internal = client ? false : internal;
    const ok = await run((db) => must(db.from(table).insert(row).select("id")), "Comment added");
    if (ok) { setBody(""); setMentions([]); }
  };

  return (
    <Card title={`Comments (${comments.length})`}>
      <ul className="space-y-4">
        {comments.map((c) => {
          const name = nameOf(c.author_id) ?? "System";
          return (
            <li key={c.id} className="flex gap-3">
              <Avatar name={name} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold">{name}</span>
                  <span className="text-xs text-muted" title={fmtDateTime(c.created_at, ws.profile.timezone)}>{timeAgo(c.created_at)}</span>
                  {c.kind === "resolution" && <Badge tone="success">Resolution note</Badge>}
                  {hasVisibility && <Badge tone={c.is_internal ? "warning" : "info"}>{c.is_internal ? "Internal" : "Visible to client"}</Badge>}
                  {isWritable(ws) && (c.author_id === ws.userId || canManageProject(ws, target.projectId)) && (
                    <button type="button" className="ml-auto text-muted hover:text-danger" aria-label="Delete comment" onClick={async () => {
                      if (await confirm({ title: "Delete this comment?", confirmLabel: "Delete", danger: true }))
                        await run((db) => mustAffect(db.from(table).delete().eq("id", c.id).select("id")), "Comment deleted");
                    }}><Trash2 size={14} /></button>
                  )}
                </div>
                <p className="mt-0.5 text-sm break-words whitespace-pre-wrap">{c.body}</p>
              </div>
            </li>
          );
        })}
      </ul>
      {comments.length === 0 && <p className="text-sm text-muted">No comments yet.</p>}
      {isWritable(ws) && (
        <div className="mt-4 border-t border-line pt-4">
          <textarea aria-label="Write a comment" className="control" rows={3} maxLength={10000} placeholder="Add a comment or technical note…" value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="mt-2 flex flex-wrap items-center gap-3">
            {mentionable.length > 0 && (
              <select aria-label="Mention someone" className="control !w-auto !py-1 !text-xs" value="" onChange={(e) => {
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
              <label className="flex items-center gap-1.5 text-xs">
                <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={internal} onChange={(e) => setInternal(e.target.checked)} />
                Internal (hidden from clients)
              </label>
            )}
            <Button variant="primary" small className="ml-auto" disabled={busy || !body.trim()} onClick={() => void submit()}>Comment</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

const MIME_BY_EXTENSION: Record<string, string> = { log: "text/plain", txt: "text/plain", md: "text/markdown", csv: "text/csv", json: "application/json", zip: "application/zip" };

export function Attachments({ target, attachments }: { target: Target; attachments: Attachment[] }) {
  const { ws, nameOf } = useLookups();
  const { run, busy } = useRun();
  const { confirm, toast } = useFeedback();
  const input = useRef<HTMLInputElement>(null);
  const client = isClient(ws);
  const [internal, setInternal] = useState(false);
  const table = `${target.kind}_attachments`;

  const upload = async (files: File[]) => {
    for (const file of files) {
      if (file.size > ATTACHMENT_MAX_BYTES) { toast(`${file.name} is larger than 10 MB`, "error"); continue; }
      const safe = file.name.replace(/[^\w.\-]+/g, "_").slice(-120);
      const path = `${ws.workspace.id}/${target.projectId}/${target.kind}s/${target.entityId}/${crypto.randomUUID()}_${safe}`;
      const type = MIME_BY_EXTENSION[safe.split(".").pop()?.toLowerCase() ?? ""] ?? (file.type || "application/octet-stream");
      await run(async (db) => {
        const bucket = db.storage.from("attachments");
        // Storage reads the type from the file itself and ignores the contentType option, so re-label it.
        const { error } = await bucket.upload(path, new File([file], safe, { type }), { contentType: type });
        if (error) throw new Error(/mime type/i.test(error.message) ? `${file.name}: this file type is not allowed` : error.message);
        const row: Record<string, unknown> = { [`${target.kind}_id`]: target.entityId, file_name: file.name.slice(-200), storage_path: path, mime_type: type, size_bytes: file.size };
        if (target.kind === "bug") row.is_internal = client ? false : internal;
        try {
          await must(db.from(table).insert(row).select("id"));
        } catch (e) {
          await bucket.remove([path]);
          throw e;
        }
      }, `Uploaded ${file.name}`);
    }
    if (input.current) input.current.value = "";
  };

  return (
    <Card title={`Attachments (${attachments.length})`} actions={isWritable(ws) && (
      <div className="flex items-center gap-3">
        {target.kind === "bug" && !client && (
          <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" className="size-4 accent-[var(--accent)]" checked={internal} onChange={(e) => setInternal(e.target.checked)} />Internal</label>
        )}
        <input ref={input} type="file" multiple hidden onChange={(e) => void upload([...(e.target.files ?? [])])} />
        <Button small disabled={busy} onClick={() => input.current?.click()}><Upload size={13} />{busy ? "Working…" : "Upload"}</Button>
      </div>
    )}>
      {attachments.length === 0 ? <p className="text-sm text-muted">No files. Up to 10 MB each: images, video, PDF, Office, text and zip.</p> : (
        <ul className="divide-y divide-line">
          {attachments.map((a) => (
            <li key={a.id} className="flex items-center gap-2 py-2 first:pt-0 last:pb-0">
              <Paperclip size={14} className="shrink-0 text-muted" />
              <div className="min-w-0 flex-1">
                <a href={`/api/attachments/${target.kind}/${a.id}`} className="block truncate text-sm font-medium hover:underline">{a.file_name}</a>
                <p className="text-xs text-muted">{fmtBytes(a.size_bytes)} · {nameOf(a.uploaded_by) ?? "System"} · {timeAgo(a.created_at)}</p>
              </div>
              {target.kind === "bug" && !client && a.is_internal && <Badge tone="warning">Internal</Badge>}
              {isWritable(ws) && (a.uploaded_by === ws.userId || canManageProject(ws, target.projectId)) && (
                <button type="button" className="text-muted hover:text-danger" aria-label={`Delete ${a.file_name}`} onClick={async () => {
                  if (!(await confirm({ title: `Delete ${a.file_name}?`, confirmLabel: "Delete", danger: true }))) return;
                  await run(async (db) => {
                    // Remove the object first: storage permissions are checked against the attachment row.
                    const { error } = await db.storage.from("attachments").remove([a.storage_path]);
                    if (error) throw error;
                    await mustAffect(db.from(table).delete().eq("id", a.id).select("id"));
                  }, "File deleted");
                }}><X size={15} /></button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function ActivityList({ items, empty = "No activity yet." }: { items: Activity[]; empty?: string }) {
  const { nameOf } = useLookups();
  const ws = useWorkspace();
  if (items.length === 0) return <Empty title={empty} />;
  return (
    <ul className="space-y-3">
      {items.map((a) => {
        const name = nameOf(a.actor_id) ?? "System";
        return (
          <li key={a.id} className="flex gap-3">
            <Avatar name={name} size={24} />
            <p className="min-w-0 text-sm break-words">
              <span className="font-medium">{name}</span> {a.summary}
              <span className="ml-2 text-xs whitespace-nowrap text-muted" title={fmtDateTime(a.created_at, ws.profile.timezone)}>{timeAgo(a.created_at)}</span>
            </p>
          </li>
        );
      })}
    </ul>
  );
}

export function StatusTimeline({ events, labels }: { events: StatusEvent[]; labels: { value: string; label: string }[] }) {
  const { ws, nameOf } = useLookups();
  const label = (v: string) => labels.find((l) => l.value === v)?.label ?? v;
  return (
    <Card title="Status history">
      <ol className="space-y-2.5 border-l border-line pl-4">
        {events.map((e) => (
          <li key={e.id} className="text-sm">
            <p className="font-medium">{e.from_status ? `${label(e.from_status)} → ${label(e.to_status)}` : `Created as ${label(e.to_status)}`}</p>
            <p className="text-xs text-muted">{nameOf(e.changed_by) ?? "System"} · {fmtDateTime(e.created_at, ws.profile.timezone)}</p>
          </li>
        ))}
      </ol>
    </Card>
  );
}
