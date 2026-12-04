"use client";
/** Ask, review, apply. Nothing the provider returns is saved until a person presses apply. */
import { Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { mayUse } from "@/lib/ai/access";
import type { Ids } from "@/lib/ai/context";
import { featureOf, type FeatureKey, type Proposal } from "@/lib/ai/features";
import { AI_WAITING } from "@/lib/ai/waiting";
import { supabase } from "@/lib/supabase/client";
import { Modal, useFeedback, useModalGuard } from "../feedback";
import { ProjectPulseLoader } from "../loader";
import { Button, Notice } from "../ui";
import { useRun } from "../use-run";
import { useLookups } from "../workspace-context";
import { APPLIERS } from "./apply";
import { requestAI, type AIResult } from "./client";
import { asText, ReadOnly, ReviewEditor, reviewed, type Excluded } from "./review";

export type Use = { label: string; run: (output: Proposal, requestId: string) => unknown };
export type AssistProps = {
  feature: FeatureKey;
  projectId?: string;
  ids?: Ids;
  initial?: Record<string, string>;
  /** Hands the reviewed text to the surrounding form instead of saving it. */
  use?: Use;
  onDone?: () => void;
};

export function AssistPanel({ feature, projectId, ids = {}, initial = {}, use, onDone }: AssistProps) {
  const { ws } = useLookups();
  const f = featureOf(feature);
  const { run, busy } = useRun();
  const { toast, confirm } = useFeedback();
  const router = useRouter();
  const guard = useModalGuard();
  const choices = f.scope === "project" ? ws.projects.filter((p) => mayUse(ws, feature, p.id)) : [];
  const [chosen, setChosen] = useState(projectId ?? choices[0]?.id ?? "");
  const [input, setInput] = useState<Record<string, string>>(() => Object.fromEntries(f.inputs.map((i) => [i.key, initial[i.key] ?? i.options?.[0]?.[0] ?? ""])));
  const [phase, setPhase] = useState<"ask" | "waiting" | "review">("ask");
  const [error, setError] = useState("");
  const [result, setResult] = useState<AIResult | null>(null);
  const [draft, setDraft] = useState<Proposal>({});
  const [excluded, setExcluded] = useState<Excluded>({});
  const applier = use ? undefined : APPLIERS[feature];
  const mayApply = !!applier && applier.allowed(ws, chosen, ids);
  const [extras, setExtras] = useState<Record<string, string>>({});
  const abort = useRef<AbortController | null>(null);
  const [titles, setTitles] = useState<Record<string, string>>({});
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => { guard?.setDirty(phase === "review" && (mayApply || !!use)); }, [guard, phase, mayApply, use]);
  const ready = f.inputs.every((i) => !i.required || input[i.key]?.trim()) && (f.scope !== "project" || !!chosen);

  const generate = async () => {
    setError("");
    setPhase("waiting");
    abort.current = new AbortController();
    const answer = await requestAI({ feature, workspaceId: ws.workspace.id, projectId: f.scope === "project" ? chosen : undefined, ids, input }, abort.current.signal);
    if ("error" in answer) {
      setError(answer.error);
      return setPhase("ask");
    }
    if (feature === "sprint_plan") {
      const { data: tasks } = await supabase().from("tasks").select("key, title").eq("project_id", chosen).limit(1000);
      setTitles(Object.fromEntries((tasks ?? []).map((t) => [t.key.toUpperCase(), t.title])));
    }
    setResult(answer);
    setDraft(answer.output);
    setExcluded({});
    setExtras(Object.fromEntries((applier?.extras?.(ws, answer.output) ?? []).map((e) => [e.key, e.value])));
    setPhase("review");
  };

  const apply = async () => {
    if (!result) return;
    const output = reviewed(f.blocks, draft, excluded);
    if (use) {
      await use.run(output, result.requestId);
      guard?.setDirty(false);
      return onDone?.();
    }
    if (!applier || !(await confirm({ title: `${applier.label}?`, body: applier.confirm, confirmLabel: applier.label }))) return;
    let applied: { summary: string; href?: string } | null = null;
    const ok = await run(async (db) => {
      applied = await applier.run({ db, ws, projectId: chosen, ids, input, output, extras });
      await db.rpc("record_ai_apply", { p_request: result.requestId, p_summary: applied.summary });
    });
    const done = applied as { summary: string; href?: string } | null;
    if (!ok || !done) return;
    guard?.setDirty(false);
    toast(`Saved ${done.summary}`, "success", done.href ? { label: "Open", run: () => router.push(done.href!) } : undefined);
    setPhase("ask");
    setResult(null);
    onDone?.();
  };

  const copy = async () => {
    try { await navigator.clipboard.writeText(asText(f.blocks, draft)); toast("Copied"); } catch { toast("Copying is not allowed in this browser", "error"); }
  };

  if (phase === "waiting") return (
    <div className="flex flex-col items-center gap-3 py-6">
      <ProjectPulseLoader animation="ai" message={AI_WAITING[feature]} />
      <p className="text-xs text-faint">Waiting for the AI provider. This can take up to a minute.</p>
      <Button small onClick={() => abort.current?.abort()}>Cancel</Button>
    </div>
  );

  if (phase === "review" && result) {
    const fields = applier?.extras?.(ws, result.output) ?? [];
    const missing = fields.some((e) => e.required && !extras[e.key]);
    return (
      <div className="space-y-4">
        <Notice>Written by AI ({result.model}). It can be wrong: check it{use || mayApply ? " and edit it before using it" : ""}. Nothing has been saved.</Notice>
        {use || mayApply
          ? <ReviewEditor blocks={f.blocks} value={draft} excluded={excluded} onChange={setDraft} onExclude={setExcluded}
              describe={feature === "sprint_plan" ? (key, item) => { const k = item.key?.toUpperCase(); return key === "picks" ? `${item.key} ${titles[k] ?? "(not in this project's backlog)"}` : item.key; } : undefined} />
          : <ReadOnly blocks={f.blocks} value={draft} />}
        {mayApply && fields.length > 0 && (
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map((e) => (
              <label key={e.key} className="block text-xs font-medium">{e.label}
                {e.type === "select"
                  ? <select className="control mt-1" value={extras[e.key] ?? ""} onChange={(x) => setExtras({ ...extras, [e.key]: x.target.value })}>{e.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
                  : <input className="control mt-1" type={e.type} value={extras[e.key] ?? ""} onChange={(x) => setExtras({ ...extras, [e.key]: x.target.value })} />}
              </label>
            ))}
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={() => { guard?.setDirty(false); setResult(null); setPhase("ask"); }}>Discard</Button>
          <Button onClick={() => void generate()}>Regenerate</Button>
          <Button onClick={() => void copy()}>Copy</Button>
          {(use || mayApply) && <Button variant="primary" disabled={busy || missing} onClick={() => void apply()}>{use?.label ?? applier!.label}</Button>}
        </div>
      </div>
    );
  }

  return (
    <form className="space-y-3.5" onSubmit={(e) => { e.preventDefault(); if (ready) void generate(); }}>
      {error && <Notice tone="danger">{error}</Notice>}
      {f.scope === "project" && !projectId && (
        <label className="block text-xs font-medium">Project
          <select className="control mt-1" value={chosen} onChange={(e) => setChosen(e.target.value)}>{choices.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        </label>
      )}
      {f.inputs.map((i) => (
        <label key={i.key} className="block text-xs font-medium">{i.label}{i.required && <span aria-hidden className="ml-0.5 text-danger">*</span>}
          {i.kind === "select"
            ? <select className="control mt-1" value={input[i.key]} onChange={(e) => setInput({ ...input, [i.key]: e.target.value })}>{i.options!.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            : <textarea className="control mt-1 font-normal" rows={i.kind === "long" ? 4 : 2} maxLength={6000} placeholder={i.placeholder} value={input[i.key]} onChange={(e) => setInput({ ...input, [i.key]: e.target.value })} />}
        </label>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="max-w-sm text-xs text-muted">Sends the relevant project text to Google Gemini. Nothing is saved until you apply it.</p>
        <Button type="submit" variant="primary" disabled={!ready}><Sparkles size={14} aria-hidden />Generate</Button>
      </div>
    </form>
  );
}

export function AssistDialog({ onClose, title, ...props }: AssistProps & { onClose: () => void; title?: string }) {
  return (
    <Modal title={title ?? featureOf(props.feature).title} onClose={onClose} wide>
      <AssistPanel {...props} onDone={() => { props.onDone?.(); onClose(); }} />
    </Modal>
  );
}

/** A contextual entry point. Absent unless AI is set up, switched on and allowed here. */
export function AssistButton({ label, small = true, variant = "secondary", ...props }: AssistProps & { label: string; small?: boolean; variant?: "secondary" | "ghost" }) {
  const { ws } = useLookups();
  const [open, setOpen] = useState(false);
  if (!ws.ai.configured || !ws.ai.enabled || !mayUse(ws, props.feature, props.projectId)) return null;
  return (
    <>
      <Button small={small} variant={variant} onClick={() => setOpen(true)}><Sparkles size={13} aria-hidden />{label}</Button>
      {open && <AssistDialog {...props} title={label} onClose={() => setOpen(false)} />}
    </>
  );
}
