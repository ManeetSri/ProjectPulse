"use client";
import { useState } from "react";
import { z } from "zod";
import { featureOf, isFeature } from "@/lib/ai/features";
import { AI_DISCLOSURE, AI_STATUS_LABELS } from "@/lib/ai/disclosure";
import { fmtDateTime } from "@/lib/format";
import { isWritable } from "@/lib/permissions";
import { Form } from "../form";
import { Badge, Button, Card, Empty, Metrics, Notice } from "../ui";
import { must, useRun } from "../use-run";
import { useLookups } from "../workspace-context";

export type AIStatus = {
  enabled: boolean; accepted_at: string | null; needs_consent: boolean; user_daily_limit: number | null; workspace_daily_limit: number | null; workspace_monthly_limit: number | null;
  used_today: number; workspace_today: number | null; workspace_month: number | null;
};
export type AIRequestRow = { id: string; feature: string; status: string; model: string; user_id: string | null; input_tokens: number | null; output_tokens: number | null; applied_at: string | null; created_at: string };
export type AIServer = { ready: boolean; problem: string; provider: string; model: string; userCap: number; workspaceCap: number };

const limit = (max: number) => z.string().trim().refine((v) => v === "" || (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= max), `A whole number from 1 to ${max}`);
const schema = z.object({ enabled: z.boolean(), accept: z.boolean(), user_daily_limit: limit(1000), workspace_daily_limit: limit(10000), workspace_monthly_limit: limit(100000) });

function ConnectionCheck({ workspaceId, ready }: { workspaceId: string; ready: boolean }) {
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const check = async () => {
    setChecking(true);
    setResult(null);
    try {
      const response = await fetch("/api/ai/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ workspaceId }) });
      const data = (await response.json()) as { ok?: boolean; model?: string; error?: string };
      setResult(data.ok ? { ok: true, message: `The provider accepted the key and knows the model ${data.model}.` } : { ok: false, message: data.error ?? "The check failed." });
    } catch {
      setResult({ ok: false, message: "Could not reach the server." });
    } finally {
      setChecking(false);
    }
  };
  return (
    <div className="space-y-2">
      <Button small disabled={!ready || checking} onClick={() => void check()}>{checking ? "Checking…" : "Test connection"}</Button>
      <div aria-live="polite">{result && <Notice tone={result.ok ? "success" : "danger"}>{result.message}</Notice>}</div>
    </div>
  );
}

export function AISettings({ status, server, requests }: { status: AIStatus; server: AIServer; requests: AIRequestRow[] }) {
  const { ws, nameOf } = useLookups();
  const { run } = useRun();
  const writable = isWritable(ws);
  const userLimit = Math.min(server.userCap, status.user_daily_limit ?? server.userCap);
  const workspaceLimit = Math.min(server.workspaceCap, status.workspace_daily_limit ?? server.workspaceCap);
  return (
    <div className="space-y-4">
      <Card title="AI assistant" description="Drafts and suggestions inside your projects. Nothing is saved until a person applies it."
        actions={<Badge dot tone={!server.ready ? "warning" : status.enabled ? "success" : "neutral"}>{!server.ready ? "Configuration required" : status.enabled ? "On" : "Off"}</Badge>}>
        <div className="space-y-4">
          {!server.ready && <Notice tone="warning">{server.problem} AI cannot run until the person who deploys ProjectPulse sets it up (see SETUP.md). Everything else works as usual.</Notice>}
          <dl className="grid gap-x-6 gap-y-2 text-[13px] sm:grid-cols-2">
            <div><dt className="text-xs text-muted">Provider</dt><dd>{server.provider}</dd></div>
            <div><dt className="text-xs text-muted">Model</dt><dd className="font-mono text-xs">{server.model}</dd></div>
          </dl>
          <p className="text-xs text-muted">The provider does not report how much of its own quota is left. Its current limits for your key are shown in Google AI Studio. The limits below are the ones ProjectPulse enforces.</p>
          <ConnectionCheck workspaceId={ws.workspace.id} ready={server.ready} />
        </div>
      </Card>

      <Card title="Processing by an external AI provider">
        <ul className="mb-4 list-disc space-y-1 pl-5 text-[13px] text-muted">{AI_DISCLOSURE.map((line) => <li key={line}>{line}</li>)}</ul>
        {status.accepted_at && !status.needs_consent && <p className="mb-3 text-xs text-muted">Accepted {fmtDateTime(status.accepted_at, ws.profile.timezone)}.</p>}
        <Form key={`${status.enabled}-${status.needs_consent}-${status.user_daily_limit}-${status.workspace_daily_limit}-${status.workspace_monthly_limit}`} schema={schema} submitLabel="Save AI settings"
          defaults={{ enabled: status.enabled, accept: !status.needs_consent, user_daily_limit: status.user_daily_limit?.toString() ?? "", workspace_daily_limit: status.workspace_daily_limit?.toString() ?? "", workspace_monthly_limit: status.workspace_monthly_limit?.toString() ?? "" }}
          fields={[
            { name: "accept", label: "I have read the points above and accept this processing for the workspace", type: "checkbox", hidden: !status.needs_consent, disabled: !writable },
            { name: "enabled", label: "Allow members of this workspace to use AI", type: "checkbox", disabled: !writable },
            { name: "user_daily_limit", label: "Requests per person per day", type: "number", step: "1",half: true, disabled: !writable, placeholder: String(server.userCap), help: `Empty uses the deployment limit of ${server.userCap}. A higher number has no effect.` },
            { name: "workspace_daily_limit", label: "Requests for the workspace per day", type: "number", step: "1",half: true, disabled: !writable, placeholder: String(server.workspaceCap), help: `Empty uses the deployment limit of ${server.workspaceCap}.` },
            { name: "workspace_monthly_limit", label: "Requests for the workspace per month", type: "number", step: "1",half: true, disabled: !writable, help: "Empty means no monthly limit beyond the daily ones." },
          ]}
          onSubmit={(v) => run((db) => must(db.rpc("set_ai_settings", {
            p_workspace: ws.workspace.id, p_enabled: v.enabled, p_accept: status.needs_consent && v.accept,
            p_user_daily: v.user_daily_limit ? Number(v.user_daily_limit) : null, p_workspace_daily: v.workspace_daily_limit ? Number(v.workspace_daily_limit) : null,
            p_workspace_monthly: v.workspace_monthly_limit ? Number(v.workspace_monthly_limit) : null,
          })), "AI settings saved")} />
      </Card>

      <Metrics items={[
        { label: "You, today", value: `${status.used_today} / ${userLimit}`, tone: status.used_today >= userLimit ? "warning" : undefined },
        { label: "Workspace, today", value: `${status.workspace_today ?? 0} / ${workspaceLimit}`, tone: (status.workspace_today ?? 0) >= workspaceLimit ? "warning" : undefined },
        { label: "Workspace, this month", value: status.workspace_monthly_limit ? `${status.workspace_month ?? 0} / ${status.workspace_monthly_limit}` : status.workspace_month ?? 0,
          tone: status.workspace_monthly_limit && (status.workspace_month ?? 0) >= status.workspace_monthly_limit ? "warning" : undefined },
      ]} />
      <p className="-mt-2 text-xs text-muted">Days and months are counted in UTC.</p>

      <Card title="Recent requests" description="What was asked for and how it ended. Prompts and answers are not stored." flush>
        {requests.length === 0 ? <Empty compact title="No AI requests yet" /> : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>When</th><th>Who</th><th>Feature</th><th>Result</th><th>Tokens</th></tr></thead>
              <tbody>{requests.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap">{fmtDateTime(r.created_at, ws.profile.timezone)}</td>
                  <td>{nameOf(r.user_id) ?? "Former member"}</td>
                  <td>{isFeature(r.feature) ? featureOf(r.feature).title : r.feature}</td>
                  <td><Badge tone={r.status === "ok" ? "success" : r.status === "pending" ? "neutral" : "warning"}>{r.applied_at ? "Applied" : AI_STATUS_LABELS[r.status] ?? "Failed"}</Badge></td>
                  <td className="tabular-nums">{r.input_tokens === null ? "—" : r.input_tokens + (r.output_tokens ?? 0)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
