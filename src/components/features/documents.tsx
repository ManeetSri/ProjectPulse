"use client";
import { Copy, Download, FileText, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { DOCUMENT_KINDS, optionOf } from "@/lib/constants";
import { fmtDate } from "@/lib/format";
import { canp, isClient, isWritable } from "@/lib/permissions";
import { documentSchema } from "@/lib/schemas";
import type { ProjectDocument } from "@/lib/types";
import { AssistButton } from "../ai/assist";
import { Modal, useFeedback } from "../feedback";
import { Form } from "../form";
import { SearchInput, Select, Toolbar } from "../toolbar";
import { Badge, Button, Card, Empty } from "../ui";
import { must, mustAffect, useRun } from "../use-run";
import { useLookups } from "../workspace-context";

function DocumentDialog({ projectId, document: doc, onClose }: { projectId: string; document?: ProjectDocument; onClose: () => void }) {
  const { run } = useRun();
  return (
    <Modal title={doc ? "Edit document" : "New document"} onClose={onClose} wide>
      <Form schema={documentSchema} onCancel={onClose} submitLabel={doc ? "Save changes" : "Save document"}
        defaults={{ title: doc?.title ?? "", kind: doc?.kind ?? "note", body: doc?.body ?? "", client_visible: doc?.client_visible ?? false }}
        fields={[
          { name: "title", label: "Title", required: true },
          { name: "kind", label: "Kind", type: "select", options: DOCUMENT_KINDS },
          { name: "body", label: "Text (Markdown)", type: "textarea", rows: 14 },
          { name: "client_visible", label: "Visible to clients on this project", type: "checkbox" },
        ]}
        onSubmit={async (v) => {
          const ok = await run((db) => doc
            ? mustAffect(db.from("documents").update(v).eq("id", doc.id).select("id"))
            : must(db.from("documents").insert({ ...v, project_id: projectId })), "Document saved");
          if (ok) onClose();
        }} />
    </Modal>
  );
}

function Detail({ document: d, onClose }: { document: ProjectDocument; onClose: () => void }) {
  const { ws, nameOf } = useLookups();
  const { run, busy } = useRun();
  const { confirm, toast } = useFeedback();
  const [editing, setEditing] = useState(false);
  const manage = isWritable(ws) && canp(ws, d.project_id, "document.manage");
  const set = (patch: Record<string, unknown>, message: string) => run((db) => mustAffect(db.from("documents").update(patch).eq("id", d.id).select("id")), message);
  const download = () => {
    const url = URL.createObjectURL(new Blob([`# ${d.title}\n\n${d.body}\n`], { type: "text/markdown" }));
    const link = Object.assign(window.document.createElement("a"), { href: url, download: `${d.title.replace(/[^\w\- ]+/g, "").trim() || "document"}.md` });
    link.click();
    URL.revokeObjectURL(url);
  };
  if (editing) return <DocumentDialog projectId={d.project_id} document={d} onClose={() => setEditing(false)} />;
  return (
    <Modal title={d.title} onClose={onClose} wide>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <Badge>{optionOf(DOCUMENT_KINDS, d.kind).label}</Badge>{d.ai_assisted && <Badge tone="accent">Drafted with AI</Badge>}{d.client_visible && !isClient(ws) && <Badge tone="info">Shared with client</Badge>}
          <span>Updated {fmtDate(d.updated_at, ws.profile.timezone)}{nameOf(d.updated_by) && ` by ${nameOf(d.updated_by)}`}</span>
        </div>
        <div className="max-h-[52dvh] overflow-y-auto rounded-md border border-line bg-surface-2 p-3 text-[13px] break-words whitespace-pre-wrap">{d.body || <span className="text-muted">This document is empty.</span>}</div>
        <div className="flex flex-wrap gap-2">
          <Button small onClick={() => void navigator.clipboard.writeText(d.body).then(() => toast("Copied"), () => toast("Copying is not allowed in this browser", "error"))}><Copy size={13} />Copy</Button>
          <Button small onClick={download}><Download size={13} />Download</Button>
          {manage && <>
            <Button small onClick={() => setEditing(true)}><Pencil size={13} />Edit</Button>
            <Button small disabled={busy} onClick={async () => {
              if (!d.client_visible && !(await confirm({ title: "Share with project clients?", body: "Clients on this project will be able to read the whole document.", confirmLabel: "Share" }))) return;
              await set({ client_visible: !d.client_visible }, d.client_visible ? "No longer shared" : "Shared with project clients");
            }}>{d.client_visible ? "Stop sharing" : "Share with client"}</Button>
            <Button small variant="danger" disabled={busy} onClick={async () => {
              if (await confirm({ title: "Archive this document?", body: "It leaves the list for everyone.", confirmLabel: "Archive", danger: true }) && await set({ archived_at: new Date().toISOString() }, "Document archived")) onClose();
            }}>Archive</Button>
          </>}
        </div>
      </div>
    </Modal>
  );
}

export function Documents({ projectId, rows }: { projectId: string; rows: ProjectDocument[] }) {
  const { ws } = useLookups();
  const [term, setTerm] = useState("");
  const [kind, setKind] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const manage = isWritable(ws) && canp(ws, projectId, "document.manage");
  const shown = rows.filter((d) => (!kind || d.kind === kind) && d.title.toLowerCase().includes(term.trim().toLowerCase()));
  const current = rows.find((d) => d.id === open);
  return (
    <>
      <Toolbar>
        <SearchInput value={term} onChange={setTerm} placeholder="Search documents" />
        <Select label="Kind" value={kind} onChange={setKind} options={DOCUMENT_KINDS} />
        <span className="ml-auto flex flex-wrap gap-2">
          <AssistButton feature="report" label="Write with AI" projectId={projectId} small={false} />
          {manage && <Button variant="primary" onClick={() => setAdding(true)}><Plus size={15} />New document</Button>}
        </span>
      </Toolbar>
      <Card title={`Documents (${shown.length})`} flush>
        {shown.length === 0 ? <Empty icon={FileText} title={rows.length ? "Nothing matches" : isClient(ws) ? "No documents have been shared yet" : "No documents yet"} /> : (
          <ul className="divide-y divide-line">
            {shown.map((d) => (
              <li key={d.id}>
                <button type="button" onClick={() => setOpen(d.id)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-left hover:bg-hover">
                  <span className="min-w-0 flex-1 basis-48"><span className="block truncate text-[13px] font-medium">{d.title}</span><span className="block text-[11px] text-faint">{optionOf(DOCUMENT_KINDS, d.kind).label} · {fmtDate(d.updated_at, ws.profile.timezone)}</span></span>
                  {d.ai_assisted && <Badge tone="accent">AI draft</Badge>}
                  {d.client_visible && !isClient(ws) && <Badge tone="info">Shared</Badge>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {current && <Detail document={current} onClose={() => setOpen(null)} />}
      {adding && <DocumentDialog projectId={projectId} onClose={() => setAdding(false)} />}
    </>
  );
}
