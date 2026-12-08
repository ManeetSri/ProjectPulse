"use client";
import { Download, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { EXPORT_CATEGORIES } from "@/lib/constants";
import { fmtBytes, fmtDateTime } from "@/lib/format";
import type { ExportJob } from "@/lib/types";
import { useFeedback } from "../feedback";
import { Badge, Button, buttonClass, Card, Empty } from "../ui";
import { must, useRun } from "../use-run";
import { useLookups } from "../workspace-context";

const box = "check";

export function ExportView({ jobs }: { jobs: ExportJob[] }) {
  const { ws, nameOf } = useLookups();
  const { run, busy } = useRun();
  const { toast, confirm } = useFeedback();
  const router = useRouter();
  const [format, setFormat] = useState<"zip" | "json" | "csv">("zip");
  const [scope, setScope] = useState<"all" | "some">("all");
  const [projects, setProjects] = useState<string[]>([]);
  // Before the newest migration the database does not know the milestone category.
  const available = EXPORT_CATEGORIES.filter((c) => ws.upToDate || c.value !== "milestones");
  const [categories, setCategories] = useState<string[]>(available.map((c) => c.value));
  const [flags, setFlags] = useState({ include_attachments: false, include_archived: true, include_deleted: false });
  const pending = jobs.some((j) => j.status === "queued" || j.status === "running");

  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(timer);
  }, [pending, router]);

  const toggle = (list: string[], value: string, on: boolean) => (on ? [...list, value] : list.filter((x) => x !== value));
  const invalid = !categories.length || (scope === "some" && !projects.length);

  const start = async (kind: "zip" | "json" | "csv", options: ExportJob["options"]) => {
    let id = "";
    const created = await run(async (db) => {
      id = await must<string>(db.rpc("create_export", { p_workspace: ws.workspace.id, p_format: kind, p_options: options }));
    }, "Export started");
    if (!created) return;
    // The job runs in its own request; its status is shown below while it works.
    void fetch(`/api/exports/${id}/run`, { method: "POST" }).then(async (r) => {
      if (!r.ok) toast(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "The export failed", "error");
      else toast("Export ready to download");
      router.refresh();
    }).catch(() => { toast("The export request was interrupted", "error"); router.refresh(); });
    router.refresh();
  };
  const generate = async () => {
    const scoped = scope === "some" ? projects : [];
    const names = ws.projects.filter((p) => scoped.includes(p.id)).map((p) => p.name).join(", ");
    if (!(await confirm({ title: "Generate this export?", body: `${format.toUpperCase()} of ${names || `the whole workspace “${ws.workspace.name}”`}, ${categories.length} data ${categories.length === 1 ? "category" : "categories"}${format === "zip" && flags.include_attachments ? ", including attachment files" : ""}. The request is recorded in the security history.`, confirmLabel: "Generate" }))) return;
    await start(format, { project_ids: scoped, categories, ...flags });
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card title="New export" description="Files contain only what your permissions allow.">
        <fieldset className="mb-4">
          <legend className="mb-1.5 text-xs font-medium text-muted">Format</legend>
          <div className="flex flex-wrap gap-2">
            {([["zip", "ZIP (JSON + CSV + files)"], ["json", "JSON"], ["csv", "CSV (zipped, one per table)"]] as const).map(([value, label]) => (
              <label key={value} className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-[13px] ${format === value ? "border-accent bg-accent-soft" : "border-line-strong hover:bg-hover"}`}>
                <input type="radio" name="format" className={box} checked={format === value} onChange={() => setFormat(value)} />{label}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="mb-4">
          <legend className="mb-1.5 text-xs font-medium text-muted">Scope</legend>
          <label className="mr-4 inline-flex items-center gap-2 text-[13px]"><input type="radio" name="scope" className={box} checked={scope === "all"} onChange={() => setScope("all")} />Whole workspace</label>
          <label className="inline-flex items-center gap-2 text-[13px]"><input type="radio" name="scope" className={box} checked={scope === "some"} onChange={() => setScope("some")} />Selected projects</label>
          {scope === "some" && (
            <div className="mt-2 max-h-40 overflow-y-auto rounded-lg border border-line p-1">
              {ws.projects.map((p) => <label key={p.id} className="flex items-center gap-2 px-2 py-1 text-[13px]"><input type="checkbox" className={box} checked={projects.includes(p.id)} onChange={(e) => setProjects(toggle(projects, p.id, e.target.checked))} />{p.name}</label>)}
            </div>
          )}
        </fieldset>
        <fieldset className="mb-4">
          <legend className="mb-1.5 flex w-full items-center justify-between text-xs font-medium text-muted">Data
            <button type="button" className="text-accent-text hover:underline" onClick={() => setCategories(categories.length === available.length ? [] : available.map((c) => c.value))}>{categories.length === available.length ? "Clear all" : "Select all"}</button>
          </legend>
          <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
            {available.map((c) => <label key={c.value} className="flex items-center gap-2 text-[13px]"><input type="checkbox" className={box} checked={categories.includes(c.value)} onChange={(e) => setCategories(toggle(categories, c.value, e.target.checked))} />{c.label}</label>)}
          </div>
        </fieldset>
        <div className="space-y-1.5 border-t border-line pt-3">
          <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" className={box} disabled={format !== "zip"} checked={format === "zip" && flags.include_attachments} onChange={(e) => setFlags({ ...flags, include_attachments: e.target.checked })} />Include attachment files (ZIP only, up to 40 MB)</label>
          <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" className={box} checked={flags.include_archived} onChange={(e) => setFlags({ ...flags, include_archived: e.target.checked })} />Include archived projects</label>
          <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" className={box} checked={flags.include_deleted} onChange={(e) => setFlags({ ...flags, include_deleted: e.target.checked })} />Include deleted records (in trash) and removed members</label>
        </div>
        <div className="mt-4 text-right"><Button variant="primary" disabled={busy || pending || invalid} onClick={() => void generate()}>{pending ? "An export is running…" : "Generate export"}</Button></div>
      </Card>
      <Card title="Export history" flush>
        {jobs.length === 0 ? <Empty icon={Download} title="No exports yet" hint="Generated files appear here for 24 hours." /> : (
          <ul className="divide-y divide-line">
            {jobs.map((j) => (
              <li key={j.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px]">
                <div className="min-w-40 flex-1">
                  <p className="font-medium uppercase">{j.format}{j.options.project_ids.length ? ` · ${j.options.project_ids.length} project(s)` : " · whole workspace"}</p>
                  <p className="text-xs text-muted">{fmtDateTime(j.created_at, ws.profile.timezone)} · {nameOf(j.requested_by) ?? "—"}{j.file_size ? ` · ${fmtBytes(j.file_size)}` : ""}{j.record_counts ? ` · ${Object.values(j.record_counts).reduce((a, b) => a + b, 0)} records` : ""}</p>
                  {j.status === "ready" && j.expires_at && <p className="text-xs text-muted">Expires {fmtDateTime(j.expires_at, ws.profile.timezone)}</p>}
                  {j.error && <p className="text-xs text-danger">{j.error}</p>}
                </div>
                <Badge dot tone={j.status === "ready" ? "success" : j.status === "failed" ? "danger" : j.status === "expired" ? "neutral" : "info"}><span className="capitalize">{j.status}</span></Badge>
                {(j.status === "queued" || j.status === "running") && <Loader2 size={15} className="animate-spin text-muted" aria-label="Working" />}
                {j.status === "ready" && <a className={buttonClass("primary", true)} href={`/api/exports/${j.id}/download`}><Download size={13} />Download</a>}
                {(j.status === "failed" || j.status === "expired") && <Button small disabled={busy || pending} onClick={() => void start(j.format, j.options)}>{j.status === "failed" ? "Retry" : "Run again"}</Button>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
