"use client";
/** Optional help setting up a new workspace. It lives outside any workspace, so it asks for consent itself. */
import { Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AI_DISCLOSURE } from "@/lib/ai/disclosure";
import { featureOf, type Proposal } from "@/lib/ai/features";
import { AI_WAITING } from "@/lib/ai/waiting";
import { useFeedback, useModalGuard } from "../feedback";
import { ProjectPulseLoader } from "../loader";
import { Button, Notice } from "../ui";
import { useRun } from "../use-run";
import { applyWorkspacePlan } from "./apply";
import { requestAI, type AIResult } from "./client";
import { ReviewEditor, reviewed, type Excluded } from "./review";

export function WorkspacePlanner({ onBack, onDone }: { onBack: () => void; onDone: () => void }) {
  const f = featureOf("workspace_plan");
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  const router = useRouter();
  const guard = useModalGuard();
  const [idea, setIdea] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<AIResult | null>(null);
  const [draft, setDraft] = useState<Proposal>({});
  const [excluded, setExcluded] = useState<Excluded>({});
  const [name, setName] = useState("");

  const generate = async () => {
    setError("");
    setWaiting(true);
    const answer = await requestAI({ feature: "workspace_plan", input: { idea }, accepted });
    setWaiting(false);
    if ("error" in answer) return setError(answer.error);
    setResult(answer);
    setDraft(answer.output);
    setExcluded({});
    guard?.setDirty(true);
  };

  const create = async () => {
    if (!result) return;
    const output = reviewed(f.blocks, draft, excluded);
    const projects = (output.projects as unknown[]).length;
    if (!(await confirm({ title: "Create this workspace?", body: `A workspace called ${name.trim()} is created with ${projects} project${projects === 1 ? "" : "s"}. Nobody is invited and no roles are given.`, confirmLabel: "Create workspace" }))) return;
    await run(async (db) => {
      const made = await applyWorkspacePlan(db, name.trim(), output);
      await db.rpc("record_ai_apply", { p_request: result.requestId, p_summary: made.summary });
      guard?.setDirty(false);
      onDone();
      router.push(`/w/${made.workspaceId}/overview`);
    }, "Workspace created");
  };

  if (waiting) return <ProjectPulseLoader animation="ai" message={AI_WAITING.workspace_plan} className="py-8" />;
  if (result) return (
    <div className="space-y-4">
      <Notice>Written by AI ({result.model}). Check and edit it. Nothing has been created.</Notice>
      <label className="block text-xs font-medium">Workspace name<span aria-hidden className="ml-0.5 text-danger">*</span>
        <input className="control mt-1 font-normal" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <ReviewEditor blocks={f.blocks} value={draft} excluded={excluded} onChange={setDraft} onExclude={setExcluded} />
      <p className="text-xs text-muted">The description and ticked projects are created. The rest is saved as a planning note in the first project.</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={() => { guard?.setDirty(false); setResult(null); }}>Discard</Button>
        <Button variant="primary" disabled={busy || name.trim().length < 2} onClick={() => void create()}>Create workspace</Button>
      </div>
    </div>
  );
  return (
    <form className="space-y-3.5" onSubmit={(e) => { e.preventDefault(); if (accepted && idea.trim()) void generate(); }}>
      {error && <Notice tone="danger">{error}</Notice>}
      <label className="block text-xs font-medium">{f.inputs[0].label}<textarea className="control mt-1 font-normal" rows={4} maxLength={4000} placeholder={f.inputs[0].placeholder} value={idea} onChange={(e) => setIdea(e.target.value)} /></label>
      <div className="space-y-2 rounded-md border border-line bg-surface-2 p-3">
        <ul className="list-disc space-y-1 pl-4 text-xs text-muted">{AI_DISCLOSURE.map((l) => <li key={l}>{l}</li>)}</ul>
        <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" className="check mt-0.5" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} /><span>Send my description to Google Gemini on these terms</span></label>
      </div>
      <div className="flex flex-wrap justify-between gap-2">
        <Button onClick={onBack}>Back to the form</Button>
        <Button type="submit" variant="primary" disabled={!accepted || !idea.trim()}><Sparkles size={14} aria-hidden />Generate</Button>
      </div>
    </form>
  );
}
