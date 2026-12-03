"use client";
import { Eye, File as FileIcon, FileArchive, FileImage, FileText, FileVideo, Trash2, Upload, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { FILE_VISIBILITY, optionOf } from "@/lib/constants";
import { fmtBytes, timeAgo } from "@/lib/format";
import { canManageFile, canShareFiles, canUpload, isClient } from "@/lib/permissions";
import type { Attachment, AttachmentTarget } from "@/lib/types";
import { uploadAttachment } from "@/lib/upload";
import { Modal, useFeedback } from "../feedback";
import { Badge, Button, Card } from "../ui";
import { friendlyError, must, useRun } from "../use-run";
import { useTrash } from "../use-trash";
import { useLookups } from "../workspace-context";

export type FilePlace = { type: AttachmentTarget; id: string; projectId: string | null; canContribute?: boolean; canEditMeeting?: boolean };

const iconFor = (mime: string) =>
  mime.startsWith("image/") ? FileImage : mime.startsWith("video/") ? FileVideo : mime === "application/zip" ? FileArchive : mime.startsWith("text/") || mime === "application/pdf" ? FileText : FileIcon;
const previewable = (mime: string) => /^image\/(png|jpeg|gif|webp)$/.test(mime) || mime === "application/pdf" || mime.startsWith("text/") || mime === "application/json";

const TEXT_PREVIEW_LIMIT = 200_000;

/**
 * Embedding the storage link directly renders nothing (the redirect cannot be framed), so
 * text and PDF files are fetched through the same permission-checked route and shown locally.
 */
function Preview({ file, onClose }: { file: Attachment; onClose: () => void }) {
  const src = `/api/attachments/${file.id}?preview=1`;
  const image = file.mime_type.startsWith("image/");
  const pdf = file.mime_type === "application/pdf";
  const [content, setContent] = useState<{ text?: string; url?: string; error?: string } | null>(null);

  useEffect(() => {
    if (image) return;
    let url = "", live = true;
    void (async () => {
      try {
        const response = await fetch(src);
        if (!response.ok) throw new Error("This file is not available.");
        if (pdf) {
          url = URL.createObjectURL(new Blob([await response.arrayBuffer()], { type: "application/pdf" }));
          if (live) setContent({ url });
        } else {
          const text = await response.text();
          if (live) setContent({ text: text.length > TEXT_PREVIEW_LIMIT ? `${text.slice(0, TEXT_PREVIEW_LIMIT)}\n\n… preview truncated. Download the file to see the rest.` : text });
        }
      } catch (e) {
        if (live) setContent({ error: friendlyError(e) });
      }
    })();
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [src, image, pdf]);

  return (
    <Modal title={file.file_name} onClose={onClose} wide>
      {image
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={src} alt={file.file_name} className="mx-auto max-h-[65vh] max-w-full" />
        : !content ? <p className="text-sm text-muted">Loading preview…</p>
        : content.error ? <p className="text-sm text-danger">{content.error}</p>
        : content.url ? <iframe src={content.url} title={file.file_name} className="h-[65vh] w-full rounded border border-line bg-white" />
        : <pre className="max-h-[65vh] overflow-auto rounded-lg bg-surface-2 p-3 text-xs break-words whitespace-pre-wrap">{content.text || "This file is empty."}</pre>}
      <div className="mt-3 text-right"><a className="text-sm font-medium text-accent-text hover:underline" href={`/api/attachments/${file.id}`}>Download</a></div>
    </Modal>
  );
}

function Access({ file, place, onClose }: { file: Attachment; place: FilePlace; onClose: () => void }) {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const [visibility, setVisibility] = useState<string>(file.visibility);
  const [people, setPeople] = useState<string[]>([]);
  const project = ws.projects.find((p) => p.id === file.project_id);
  const candidates = ws.members.filter((m) => m.user_id !== file.uploaded_by &&
    (!project || project.member_ids.includes(m.user_id) || ["owner", "admin"].includes(m.role) || (project.visibility === "workspace" && m.role !== "client")));
  const options = FILE_VISIBILITY.filter((o) => (place.type === "workspace" ? ["workspace", "private"] : ["project", "client", "private"]).includes(o.value)
    && (o.value !== "client" || canShareFiles(ws, place) || file.visibility === "client"));
  return (
    <Modal title={`Who can see ${file.file_name}`} onClose={onClose}>
      <select aria-label="Visibility" className="control" value={visibility} onChange={(e) => setVisibility(e.target.value)}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <p className="mt-2 text-sm text-muted">
        {visibility === "client" ? "Clients who can open this record will be able to download the file." : visibility === "private" ? "Only the uploader and the people ticked below." : visibility === "workspace" ? "Everyone on the internal team of this workspace." : "Internal people who can access this project."}
      </p>
      {visibility === "private" && (
        <div className="mt-3 max-h-48 overflow-y-auto rounded-lg border border-line p-1">
          {candidates.map((m) => (
            <label key={m.user_id} className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-surface-2">
              <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={people.includes(m.user_id)} onChange={(e) => setPeople(e.target.checked ? [...people, m.user_id] : people.filter((x) => x !== m.user_id))} />{m.name}
            </label>
          ))}
        </div>
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={busy} onClick={async () => {
          if (visibility === "client" && file.visibility !== "client" && !window.confirm("Share this file with clients?")) return;
          if (await run((db) => must(db.rpc("set_attachment_visibility", { p_id: file.id, p_visibility: visibility, p_user_ids: people })), "Visibility updated")) onClose();
        }}>Save</Button>
      </div>
    </Modal>
  );
}

export function Files({ place, files, title = "Attachments" }: { place: FilePlace; files: Attachment[]; title?: string }) {
  const { ws, nameOf } = useLookups();
  const { run, busy } = useRun();
  const { toast } = useFeedback();
  const { trash } = useTrash();
  const input = useRef<HTMLInputElement>(null);
  const [visibility, setVisibility] = useState("");
  const [progress, setProgress] = useState<{ name: string; percent: number } | null>(null);
  const [preview, setPreview] = useState<Attachment | null>(null);
  const [access, setAccess] = useState<Attachment | null>(null);
  const client = isClient(ws);
  const uploadable = canUpload(ws, { ...place });
  const choices = FILE_VISIBILITY.filter((o) => (place.type === "workspace" ? ["workspace", "private"] : ["project", "client", "private"]).includes(o.value) && (o.value !== "client" || canShareFiles(ws, place)));

  const send = async (list: File[]) => {
    for (const file of list) {
      setProgress({ name: file.name, percent: 0 });
      try {
        await uploadAttachment(place, file, visibility || null, (percent) => setProgress({ name: file.name, percent }));
        toast(`Uploaded ${file.name}`);
      } catch (e) {
        toast(friendlyError(e), "error");
      }
    }
    setProgress(null);
    if (input.current) input.current.value = "";
    await run(async () => {});
  };

  return (
    <Card title={`${title} (${files.length})`} actions={uploadable && (
      <div className="flex flex-wrap items-center gap-2">
        {!client && (
          <select aria-label="Visibility of new uploads" className="control !w-44 !py-1 !text-xs" value={visibility} onChange={(e) => setVisibility(e.target.value)}>
            {choices.map((o, i) => <option key={o.value} value={i === 0 ? "" : o.value}>{o.label}</option>)}
          </select>
        )}
        <input ref={input} type="file" multiple hidden onChange={(e) => void send([...(e.target.files ?? [])])} />
        <Button small disabled={busy || !!progress} onClick={() => input.current?.click()}><Upload size={13} />Upload</Button>
      </div>
    )}>
      {progress && (
        <div className="mb-3" role="status">
          <p className="mb-1 truncate text-xs text-muted">Uploading {progress.name}… {progress.percent}%</p>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-2"><div className="h-full bg-accent" style={{ width: `${progress.percent}%` }} /></div>
        </div>
      )}
      {files.length === 0 ? <p className="text-sm text-muted">No files{uploadable ? ". Up to 10 MB each: images, video, PDF, Office, text and zip." : " you can see here."}</p> : (
        <ul className="divide-y divide-line">
          {files.map((file) => {
            const Icon = iconFor(file.mime_type);
            const manage = canManageFile(ws, file, place);
            const tone = optionOf(FILE_VISIBILITY, file.visibility);
            return (
              <li key={file.id} className="flex items-center gap-2 py-2 first:pt-0 last:pb-0">
                <Icon size={16} className="shrink-0 text-muted" aria-hidden />
                <div className="min-w-0 flex-1">
                  <a href={`/api/attachments/${file.id}`} className="block truncate text-sm font-medium hover:underline">{file.file_name}</a>
                  <p className="truncate text-xs text-muted">{fmtBytes(file.size_bytes)} · {file.mime_type.split("/").pop()?.slice(0, 20)} · {nameOf(file.uploaded_by) ?? "System"} · {timeAgo(file.created_at)}</p>
                </div>
                {!client && <Badge tone={tone.tone}>{tone.label}</Badge>}
                {previewable(file.mime_type) && <button type="button" className="p-1 text-muted hover:text-ink" aria-label={`Preview ${file.file_name}`} onClick={() => setPreview(file)}><Eye size={15} /></button>}
                {manage && !client && <button type="button" className="p-1 text-muted hover:text-ink" aria-label={`Change who can see ${file.file_name}`} onClick={() => setAccess(file)}><Users size={15} /></button>}
                {manage && <button type="button" className="p-1 text-muted hover:text-danger" aria-label={`Delete ${file.file_name}`} onClick={() => void trash("attachment", file.id, file.file_name)}><Trash2 size={15} /></button>}
              </li>
            );
          })}
        </ul>
      )}
      {preview && <Preview file={preview} onClose={() => setPreview(null)} />}
      {access && <Access file={access} place={place} onClose={() => setAccess(null)} />}
    </Card>
  );
}
