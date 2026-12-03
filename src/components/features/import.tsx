"use client";
import { FileUp, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { parseCsv } from "@/lib/csv";
import { canCreateTask, canp } from "@/lib/permissions";
import { supabase } from "@/lib/supabase/client";
import { guessMapping, IMPORT_FIELDS, prepareRows, type Mapping } from "@/lib/task-import";
import { Modal, useFeedback } from "../feedback";
import { Badge, Button, Notice, Progress } from "../ui";
import { friendlyError } from "../use-run";
import { teamOf, useLookups } from "../workspace-context";

const MAX_ROWS = 1000, BATCH = 100;
type Summary = { created: number; skipped: number; failed: { line: number; title: string; message: string }[] };

function ImportDialog({ onClose }: { onClose: () => void }) {
  const { ws } = useLookups();
  const { toast, confirm } = useFeedback();
  const router = useRouter();
  const projects = ws.projects.filter((p) => canCreateTask(ws, p.id));
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [file, setFile] = useState<{ name: string; headers: string[]; data: string[][] } | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [skip, setSkip] = useState(true);
  const [progress, setProgress] = useState<number | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [problem, setProblem] = useState("");
  // Without assignment rights a person may only assign to themself.
  const people = teamOf(ws, projectId).filter((m) => canp(ws, projectId, "task.assign") || m.user_id === ws.userId);
  const rows = useMemo(() => (file ? prepareRows(file.data, mapping, people) : []), [file, mapping, people]);
  const valid = rows.filter((r) => r.row), invalid = rows.filter((r) => !r.row);

  const read = async (chosen: File | undefined) => {
    setProblem(""); setFile(null); setSummary(null);
    if (!chosen) return;
    if (!/\.csv$/i.test(chosen.name)) return setProblem("Choose a .csv file.");
    if (chosen.size > 1024 * 1024) return setProblem("The file is larger than 1 MB. Split it into smaller files.");
    try {
      const [headers, ...data] = parseCsv(await chosen.text());
      if (!headers || !data.length) return setProblem("The file needs a header row and at least one task.");
      if (data.length > MAX_ROWS) return setProblem(`The file has ${data.length} rows; the limit is ${MAX_ROWS}.`);
      setFile({ name: chosen.name, headers, data });
      setMapping(guessMapping(headers));
    } catch (e) {
      setProblem(`The file could not be read: ${friendlyError(e)}`);
    }
  };

  const run = async () => {
    const project = projects.find((p) => p.id === projectId)!;
    if (!(await confirm({ title: `Import ${valid.length} task(s) into ${project.name}?`, body: invalid.length ? `${invalid.length} invalid row(s) are left out.` : "Every row passed the checks.", confirmLabel: "Import" }))) return;
    const total: Summary = { created: 0, skipped: 0, failed: [] };
    setProgress(0);
    try {
      for (let i = 0; i < valid.length; i += BATCH) {
        const batch = valid.slice(i, i + BATCH);
        const { data, error } = await supabase().rpc("import_tasks", { p_project: projectId, p_rows: batch.map((r) => r.row), p_skip_duplicates: skip });
        if (error) throw error;
        const result = data as { created: number; skipped: number; failed: { row: number; title: string; message: string }[] };
        total.created += result.created; total.skipped += result.skipped;
        total.failed.push(...result.failed.map((f) => ({ line: batch[f.row - 1]?.line ?? 0, title: f.title, message: f.message })));
        setProgress(Math.round(((i + batch.length) / valid.length) * 100));
      }
      toast(`Imported ${total.created} task(s)`);
    } catch (e) {
      toast(friendlyError(e), "error");
      setProblem(`The import stopped: ${friendlyError(e)}. Tasks imported before that remain.`);
    }
    setSummary(total);
    setProgress(null);
    router.refresh();
  };

  return (
    <Modal title="Import tasks from CSV" onClose={onClose} wide>
      {summary ? (
        <div className="space-y-3">
          {problem && <Notice tone="danger">{problem}</Notice>}
          <Notice tone={summary.failed.length ? "warning" : "success"}>{summary.created} created · {summary.skipped} skipped as duplicates · {summary.failed.length} refused{invalid.length ? ` · ${invalid.length} left out as invalid` : ""}</Notice>
          {summary.failed.length > 0 && <ul className="max-h-48 space-y-1 overflow-y-auto text-xs">{summary.failed.map((f) => <li key={f.line}>Line {f.line} “{f.title}”: {f.message}</li>)}</ul>}
          <div className="flex justify-end"><Button variant="primary" onClick={onClose}>Done</Button></div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-xs font-medium">Project<select className="control mt-1" value={projectId} onChange={(e) => setProjectId(e.target.value)}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
            <label className="text-xs font-medium">CSV file (UTF-8, header row, up to {MAX_ROWS} rows)<input type="file" accept=".csv,text/csv" className="control mt-1 !py-1" onChange={(e) => void read(e.target.files?.[0])} /></label>
          </div>
          {problem && <Notice tone="danger">{problem}</Notice>}
          {file && (
            <>
              <fieldset>
                <legend className="mb-1.5 text-xs font-semibold">Match columns</legend>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {IMPORT_FIELDS.map(([field, label]) => (
                    <label key={field} className="grid grid-cols-[9.5rem_minmax(0,1fr)] items-center gap-2 text-xs text-muted">{label}
                      <select className="control" value={mapping[field] ?? ""} onChange={(e) => setMapping({ ...mapping, [field]: e.target.value === "" ? undefined : Number(e.target.value) })}>
                        <option value="">Not imported</option>{file.headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                      </select>
                    </label>
                  ))}
                </div>
              </fieldset>
              <div>
                <p className="mb-1.5 flex flex-wrap items-center gap-2 text-xs font-semibold">Preview <Badge tone="success">{valid.length} ready</Badge>{invalid.length > 0 && <Badge tone="danger">{invalid.length} with errors</Badge>}</p>
                <div className="max-h-56 overflow-auto rounded-md border border-line">
                  <table className="table"><thead><tr><th>Line</th><th>Title</th><th>Result</th></tr></thead><tbody>
                    {[...invalid, ...valid].slice(0, 50).map((r) => <tr key={r.line}><td className="tabular-nums">{r.line}</td><td className="w-1/2 break-words">{r.title || <span className="text-faint">(empty)</span>}</td><td className="text-xs">{r.row ? <span className="text-success">Ready</span> : <span className="text-danger">{r.errors.join("; ")}</span>}</td></tr>)}
                  </tbody></table>
                </div>
              </div>
              <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" className="check" checked={skip} onChange={(e) => setSkip(e.target.checked)} />Skip rows whose title already exists in the project</label>
            </>
          )}
          {progress !== null && <div role="status"><p className="mb-1 text-xs text-muted">Importing…</p><Progress value={progress} label="Import progress" /></div>}
          <div className="flex justify-end gap-2">
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={!valid.length || progress !== null} onClick={() => void run()}><Upload size={14} />Import {valid.length || ""}</Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

export function ImportTasksButton() {
  const { ws } = useLookups();
  const [open, setOpen] = useState(false);
  if (!ws.upToDate || !canCreateTask(ws)) return null;
  return (
    <>
      <Button onClick={() => setOpen(true)}><FileUp size={14} />Import CSV</Button>
      {open && <ImportDialog onClose={() => setOpen(false)} />}
    </>
  );
}
