"use client";
import { FlaskConical, Pencil, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { optionOf, TEST_KINDS, TEST_RESULTS } from "@/lib/constants";
import { fmtDateTime } from "@/lib/format";
import { canp, isWritable } from "@/lib/permissions";
import { nullable, testCaseSchema } from "@/lib/schemas";
import { supabase } from "@/lib/supabase/client";
import type { Requirement, TestCase, TestRun } from "@/lib/types";
import { AssistButton } from "../ai/assist";
import { Modal, useFeedback } from "../feedback";
import { Form } from "../form";
import { SearchInput, Select, Toolbar } from "../toolbar";
import { Badge, Button, Card, Empty, Status } from "../ui";
import { must, mustAffect, useRun } from "../use-run";
import { useLookups } from "../workspace-context";
import { testSummary } from "@/lib/home";
import { NewBugButton } from "../dialogs/bug-dialog";

type Req = Pick<Requirement, "id" | "number" | "title">;

function CaseDialog({ projectId, testCase, requirements, onClose }: { projectId: string; testCase?: TestCase; requirements: Req[]; onClose: () => void }) {
  const { run } = useRun();
  return (
    <Modal title={testCase ? `Edit TC-${testCase.number}` : "New test case"} onClose={onClose} wide>
      <Form schema={testCaseSchema} onCancel={onClose} submitLabel={testCase ? "Save changes" : "Add test case"}
        defaults={{ title: testCase?.title ?? "", kind: testCase?.kind ?? "positive", requirement_id: testCase?.requirement_id ?? "", preconditions: testCase?.preconditions ?? "", steps: testCase?.steps ?? "", expected_result: testCase?.expected_result ?? "" }}
        fields={[
          { name: "title", label: "Title", required: true },
          { name: "kind", label: "Kind", type: "select", half: true, options: TEST_KINDS },
          { name: "requirement_id", label: "Covers requirement", type: "select", half: true, options: [{ value: "", label: "None" }, ...requirements.map((r) => ({ value: r.id, label: `REQ-${r.number} ${r.title}` }))] },
          { name: "preconditions", label: "Preconditions", type: "textarea", rows: 2 },
          { name: "steps", label: "Steps", type: "textarea", rows: 5 },
          { name: "expected_result", label: "Expected result", type: "textarea", rows: 2 },
        ]}
        onSubmit={async (v) => {
          const row = { ...v, requirement_id: nullable(v.requirement_id) };
          const ok = await run((db) => testCase
            ? mustAffect(db.from("test_cases").update(row).eq("id", testCase.id).select("id"))
            : must(db.from("test_cases").insert({ ...row, project_id: projectId })), testCase ? "Test case saved" : "Test case added");
          if (ok) onClose();
        }} />
    </Modal>
  );
}

function Runs({ testCase }: { testCase: TestCase }) {
  const { ws, nameOf } = useLookups();
  const [runs, setRuns] = useState<TestRun[] | null>(null);
  useEffect(() => {
    void supabase().from("test_runs").select("id, test_case_id, result, note, run_by, run_at").eq("test_case_id", testCase.id).order("run_at", { ascending: false }).limit(20)
      .then(({ data }) => setRuns((data ?? []) as TestRun[]));
  }, [testCase.id, testCase.last_run_at]);
  if (!runs?.length) return <p className="text-xs text-muted">{runs ? "Never run." : "Loading runs…"}</p>;
  return (
    <ul className="divide-y divide-line rounded-md border border-line">
      {runs.map((r) => (
        <li key={r.id} className="px-3 py-2 text-xs">
          <p className="flex flex-wrap items-center gap-2"><Status options={TEST_RESULTS} value={r.result} /><span className="text-muted">{nameOf(r.run_by) ?? "Former member"} · {fmtDateTime(r.run_at, ws.profile.timezone)}</span></p>
          {r.note && <p className="mt-1 break-words whitespace-pre-wrap">{r.note}</p>}
        </li>
      ))}
    </ul>
  );
}

function Detail({ testCase: c, requirements, onClose }: { testCase: TestCase; requirements: Req[]; onClose: () => void }) {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState("");
  const manage = isWritable(ws) && canp(ws, c.project_id, "test.manage");
  const execute = isWritable(ws) && canp(ws, c.project_id, "test.execute");
  const requirement = requirements.find((r) => r.id === c.requirement_id);
  const record = async (result: string) => {
    if (await run((db) => must(db.rpc("record_test_run", { p_case: c.id, p_result: result, p_note: note })), "Result recorded")) setNote("");
  };
  if (editing) return <CaseDialog projectId={c.project_id} testCase={c} requirements={requirements} onClose={() => setEditing(false)} />;
  return (
    <Modal title={`TC-${c.number} ${c.title}`} onClose={onClose} wide>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2"><Status options={TEST_RESULTS} value={c.last_result ?? "not_run"} /><Badge>{optionOf(TEST_KINDS, c.kind).label}</Badge>{requirement && <span className="text-xs text-muted">Covers REQ-{requirement.number} {requirement.title}</span>}</div>
        {[["Preconditions", c.preconditions], ["Steps", c.steps], ["Expected result", c.expected_result]].map(([title, body]) => body && (
          <section key={title}><h3 className="mb-1 text-xs font-semibold text-muted">{title}</h3><p className="text-sm break-words whitespace-pre-wrap">{body}</p></section>
        ))}
        {execute && (
          <section className="space-y-2 border-t border-line pt-3">
            <label className="block text-xs font-medium">Record a run<textarea className="control mt-1 font-normal" rows={2} maxLength={4000} placeholder="Build, device, what you saw (optional)" value={note} onChange={(e) => setNote(e.target.value)} /></label>
            <div className="flex flex-wrap gap-2">{(["passed", "failed", "blocked"] as const).map((r) => <Button key={r} small disabled={busy} onClick={() => void record(r)}>{optionOf(TEST_RESULTS, r).label}</Button>)}</div>
            {c.last_result === "failed" && <div className="flex flex-wrap items-center gap-2 text-xs text-muted"><span>Found a defect?</span><NewBugButton projectId={c.project_id} variant="secondary" small /></div>}
          </section>
        )}
        <section><h3 className="mb-1 text-xs font-semibold text-muted">Runs</h3><Runs testCase={c} /></section>
        {manage && (
          <div className="flex flex-wrap gap-2 border-t border-line pt-3">
            <Button small onClick={() => setEditing(true)}><Pencil size={13} />Edit</Button>
            <Button small variant="danger" disabled={busy} onClick={async () => {
              if (await confirm({ title: "Archive this test case?", body: "It leaves the list. Its recorded runs are kept.", confirmLabel: "Archive", danger: true })
                && await run((db) => mustAffect(db.from("test_cases").update({ archived_at: new Date().toISOString() }).eq("id", c.id).select("id")), "Test case archived")) onClose();
            }}>Archive</Button>
          </div>
        )}
      </div>
    </Modal>
  );
}

export function TestCases({ projectId, rows, requirements }: { projectId: string; rows: TestCase[]; requirements: Req[] }) {
  const { ws } = useLookups();
  const [term, setTerm] = useState("");
  const [result, setResult] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const manage = isWritable(ws) && canp(ws, projectId, "test.manage");
  const shown = rows.filter((c) => (!result || (c.last_result ?? "not_run") === result) && c.title.toLowerCase().includes(term.trim().toLowerCase()));
  const current = rows.find((c) => c.id === open);
  const covered = new Set(rows.map((c) => c.requirement_id).filter(Boolean)).size;
  const { failed, blocked, notRun } = testSummary(rows, []);
  const summary = [failed.length && `${failed.length} failed`, blocked.length && `${blocked.length} blocked`, notRun.length && `${notRun.length} not run`].filter(Boolean).join(", ");
  return (
    <>
      <Toolbar>
        <SearchInput value={term} onChange={setTerm} placeholder="Search test cases" />
        <Select label="Result" value={result} onChange={setResult} options={TEST_RESULTS} />
        <span className="ml-auto flex flex-wrap gap-2">
          <AssistButton feature="coverage_gaps" label="Find gaps with AI" projectId={projectId} small={false} />
          <AssistButton feature="test_cases" label="Generate with AI" projectId={projectId} small={false} />
          {manage && <Button variant="primary" onClick={() => setAdding(true)}><Plus size={15} />New test case</Button>}
        </span>
      </Toolbar>
      <Card title={`Test cases (${shown.length})`} description={[summary, requirements.length ? `${covered} of ${requirements.length} requirements have a test case.` : ""].filter(Boolean).join(" · ") || undefined} flush>
        {shown.length === 0 ? <Empty icon={FlaskConical} title={rows.length ? "Nothing matches" : "No test cases yet"} /> : (
          <ul className="divide-y divide-line">
            {shown.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => setOpen(c.id)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-left hover:bg-hover">
                  <span className="w-14 shrink-0 font-mono text-xs text-faint">TC-{c.number}</span>
                  <span className="min-w-0 flex-1 basis-48 text-sm font-medium break-words sm:truncate">{c.title}</span>
                  <Badge>{optionOf(TEST_KINDS, c.kind).label}</Badge>
                  <Status options={TEST_RESULTS} value={c.last_result ?? "not_run"} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {current && <Detail testCase={current} requirements={requirements} onClose={() => setOpen(null)} />}
      {adding && <CaseDialog projectId={projectId} requirements={requirements} onClose={() => setAdding(false)} />}
    </>
  );
}
