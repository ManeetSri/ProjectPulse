"use client";
import { Check, Minus } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { BUG_STATUSES, NOTIFICATION_TYPES, SEVERITIES, TASK_PRIORITIES, TASK_STATUSES, type WorkflowSettings } from "@/lib/constants";
import { isAdmin, isWritable } from "@/lib/permissions";
import { enablePush, disablePush, pushConfigured, pushState } from "@/lib/push";
import { passwordSchema, profileSchema, workspaceSchema, nullable } from "@/lib/schemas";
import { applyTheme, type Theme } from "@/lib/theme";
import type { WorkspaceSettings } from "@/lib/types";
import { useFeedback } from "../feedback";
import { Form } from "../form";
import { Button, Card, Notice } from "../ui";
import { friendlyError, must, mustAffect, useRun } from "../use-run";
import { useLookups } from "../workspace-context";
import { timeZones } from "../dialogs/meeting-dialog";
import { WorkspaceActions } from "../workspaces";

const check = "size-4 accent-[var(--accent)]";

export function ProfileSettings() {
  const { ws } = useLookups();
  const { run } = useRun();
  const p = ws.profile;
  return (
    <Card title="Profile" className="max-w-xl">
      <Form schema={profileSchema} defaults={{ full_name: p.full_name, job_title: p.job_title, timezone: p.timezone, default_workspace_id: p.default_workspace_id ?? "" }}
        fields={[
          { name: "full_name", label: "Full name" },
          { name: "job_title", label: "Job title" },
          { name: "timezone", label: "Time zone", type: "select", options: timeZones().some((z) => z.value === p.timezone) ? timeZones() : [{ value: p.timezone, label: p.timezone }, ...timeZones()] },
          { name: "default_workspace_id", label: "Workspace to open after sign-in", type: "select", options: [{ value: "", label: "Automatic" }, ...ws.memberships.map((m) => ({ value: m.workspace.id, label: m.workspace.name }))] },
        ]}
        onSubmit={(v) => run((db) => mustAffect(db.from("profiles").update({ ...v, default_workspace_id: nullable(v.default_workspace_id) }).eq("id", p.id).select("id")), "Profile saved")} />
      <p className="mt-3 text-xs text-muted">Signed in as {p.email}.</p>
    </Card>
  );
}

export function SecuritySettings() {
  const { run } = useRun();
  const [version, setVersion] = useState(0);
  return (
    <Card title="Change password" className="max-w-xl">
      <Form key={version} schema={passwordSchema} defaults={{ password: "", confirm: "" }} submitLabel="Update password"
        fields={[{ name: "password", label: "New password", type: "password" }, { name: "confirm", label: "Repeat new password", type: "password" }]}
        onSubmit={async (v) => {
          if (await run(async (db) => { const { error } = await db.auth.updateUser({ password: v.password }); if (error) throw error; }, "Password updated")) setVersion(version + 1);
        }} />
      <div className="mt-4 border-t border-line pt-4">
        <Button onClick={() => void run(async (db) => { const { error } = await db.auth.signOut({ scope: "others" }); if (error) throw error; }, "Signed out of other devices")}>Sign out of other devices</Button>
      </div>
    </Card>
  );
}

export function ThemeSettings() {
  const { ws } = useLookups();
  const { run } = useRun();
  const [theme, setTheme] = useState<Theme>(ws.profile.theme);
  return (
    <Card title="Theme" className="max-w-xl">
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">Theme</legend>
        {(["light", "dark", "system"] as const).map((t) => (
          <label key={t} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-4 py-2 text-sm capitalize ${theme === t ? "border-accent bg-accent-soft" : "border-line"}`}>
            <input type="radio" name="theme" className={check} checked={theme === t} onChange={() => {
              setTheme(t); applyTheme(t);
              void run((db) => mustAffect(db.from("profiles").update({ theme: t }).eq("id", ws.userId).select("id")), "Theme saved");
            }} />{t}
          </label>
        ))}
      </fieldset>
    </Card>
  );
}

type Pref = { type: string; in_app: boolean; push: boolean };

export function NotificationPrefs({ prefs }: { prefs: Pref[] }) {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const { toast } = useFeedback();
  const [state, setState] = useState<"loading" | "on" | "off" | "blocked" | "unsupported">("loading");
  useEffect(() => { void pushState().then(setState); }, []);
  const of = (type: string) => prefs.find((p) => p.type === type) ?? { type, in_app: true, push: true };
  const set = (type: string, change: Partial<Pref>) => run((db) => must(db.from("notification_preferences").upsert({ ...of(type), ...change, user_id: ws.userId })), "Preference saved");

  const toggle = async () => {
    try {
      if (state === "on") { await disablePush(); setState("off"); toast("Push turned off on this device"); }
      else { await enablePush(); setState("on"); toast("Push turned on for this device"); }
    } catch (e) {
      toast(friendlyError(e), "error");
      setState(await pushState());
    }
  };

  return (
    <div className="max-w-2xl space-y-4">
      <Card title="Browser push notifications (Firebase)">
        {!pushConfigured ? <Notice tone="warning">Push is not set up on this deployment. Add the Firebase environment variables to enable it. In-app notifications work without it.</Notice>
          : state === "unsupported" ? <Notice tone="warning">This browser does not support web push. On iPhone and iPad, add the app to the Home Screen first.</Notice>
          : state === "blocked" ? <Notice tone="warning">Notifications are blocked for this site in your browser settings.</Notice>
          : <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm">{state === "on" ? "This device receives push notifications." : "Get notified on this device, even when the tab is closed."}</p><Button variant={state === "on" ? "secondary" : "primary"} disabled={state === "loading"} onClick={() => void toggle()}>{state === "on" ? "Turn off" : "Enable push"}</Button></div>}
      </Card>
      <Card title="What to notify me about" flush>
        <table className="table">
          <thead><tr><th>Event</th><th className="w-20">In app</th><th className="w-20">Push</th></tr></thead>
          <tbody>
            {NOTIFICATION_TYPES.map((t) => (
              <tr key={t.value}>
                <td>{t.label}{ws.workspace.settings.muted_notifications?.includes(t.value) && <span className="ml-2 text-xs text-warning">turned off for this workspace</span>}</td>
                <td><input type="checkbox" aria-label={`${t.label} in app`} className={check} disabled={busy} checked={of(t.value).in_app} onChange={(e) => void set(t.value, { in_app: e.target.checked })} /></td>
                <td><input type="checkbox" aria-label={`${t.label} push`} className={check} disabled={busy || !of(t.value).in_app} checked={of(t.value).push && of(t.value).in_app} onChange={(e) => void set(t.value, { push: e.target.checked })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="border-t border-line px-4 py-2 text-xs text-muted">These preferences apply to all your workspaces.</p>
      </Card>
    </div>
  );
}

function useWorkspaceSettings() {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const save = (settings: WorkspaceSettings, message: string) =>
    run((db) => mustAffect(db.from("workspaces").update({ settings }).eq("id", ws.workspace.id).select("id")), message);
  return { ws, save, busy, run, locked: !isAdmin(ws) || !isWritable(ws) };
}

export function WorkspaceProfile() {
  const { ws, run } = useWorkspaceSettings();
  const w = ws.workspace;
  return (
    <div className="max-w-xl space-y-4">
      <Card title="Workspace profile">
        <Form schema={workspaceSchema} defaults={{ name: w.name, description: w.description }}
          fields={[{ name: "name", label: "Name", disabled: !isWritable(ws) }, { name: "description", label: "Description", type: "textarea", disabled: !isWritable(ws) }]}
          onSubmit={(v) => run((db) => mustAffect(db.from("workspaces").update(v).eq("id", w.id).select("id")), "Workspace saved")} />
      </Card>
      <Card title={w.archived_at ? "Restore or delete" : "Archive"}>
        <p className="mb-3 text-sm text-muted">{w.archived_at ? "Restore to make changes again. Only the owner can delete an archived workspace." : "Archiving makes the workspace read-only. It can be restored."}</p>
        <WorkspaceActions workspace={{ id: w.id, name: w.name, archived: !!w.archived_at }} isAdmin={isAdmin(ws)} isOwner={w.owner_id === ws.userId} />
      </Card>
    </div>
  );
}

const MATRIX: [string, boolean[]][] = [
  // admin, project manager, developer, QA, client
  ["Manage members, roles and workspace settings", [true, false, false, false, false]],
  ["Access every project and workspace-wide activity", [true, false, false, false, false]],
  ["Edit assigned projects, members and sprints", [true, true, false, false, false]],
  ["Assign tasks and change any field", [true, true, false, false, false]],
  ["Update progress on assigned tasks", [true, true, true, true, false]],
  ["Move tasks through review and QA testing", [true, true, false, true, false]],
  ["Triage, assign, reject and verify bugs", [true, true, false, true, false]],
  ["Fix bugs assigned to them", [true, true, true, true, false]],
  ["Schedule meetings", [true, true, false, false, false]],
  ["See internal notes, comments and team analytics", [true, true, true, true, false]],
  ["View shared progress and report bugs", [true, true, true, true, true]],
];

const TOGGLES = [
  ["developers_can_create_tasks", "Developers can create tasks", true],
  ["qa_can_create_tasks", "QA engineers can create tasks", true],
  ["pm_can_create_projects", "Project managers can create projects", false],
  ["clients_can_report_bugs", "Clients can submit bugs and feedback", true],
] as const;

export function RoleSettings() {
  const { ws, save, busy, locked } = useWorkspaceSettings();
  const permissions = ws.workspace.settings.permissions ?? {};
  return (
    <div className="space-y-4">
      <Card title="Workspace permissions">
        <div className="space-y-2">
          {TOGGLES.map(([key, label, fallback]) => (
            <label key={key} className="flex items-center gap-2 text-sm">
              <input type="checkbox" className={check} disabled={busy || locked} checked={permissions[key] ?? fallback}
                onChange={(e) => void save({ ...ws.workspace.settings, permissions: { ...permissions, [key]: e.target.checked } }, "Permission saved")} />{label}
            </label>
          ))}
        </div>
        <p className="mt-3 text-xs text-muted">Enforced by database policies. Only admins can change them.</p>
      </Card>
      <Card title="What each role can do" flush>
        <div className="overflow-x-auto"><table className="table">
          <thead><tr><th>Capability</th><th>Admin</th><th>PM</th><th>Developer</th><th>QA</th><th>Client</th></tr></thead>
          <tbody>{MATRIX.map(([label, cells]) => <tr key={label}><td className="min-w-60">{label}</td>{cells.map((on, i) => <td key={i}>{on ? <Check size={16} className="text-success" aria-label="Yes" /> : <Minus size={16} className="text-muted" aria-label="No" />}</td>)}</tr>)}</tbody>
        </table></div>
      </Card>
    </div>
  );
}

export function WorkflowEditor() {
  const { ws, save, busy, locked } = useWorkspaceSettings();
  const [draft, setDraft] = useState<WorkflowSettings>(ws.workspace.settings.workflow ?? {});
  const hidden = draft.hiddenTaskStatuses ?? [];
  const group = (title: string, key: "taskLabels" | "bugLabels" | "priorityLabels" | "severityLabels", options: { value: string; label: string }[], hideable?: boolean) => (
    <Card title={title}>
      <div className="space-y-2">
        {options.map((o) => (
          <div key={o.value} className="grid grid-cols-[7rem_1fr_auto] items-center gap-3">
            <span className="text-sm text-muted">{o.label}</span>
            <input aria-label={`Name for ${o.label}`} className="control" maxLength={30} placeholder={o.label} disabled={locked} value={draft[key]?.[o.value] ?? ""}
              onChange={(e) => setDraft({ ...draft, [key]: { ...draft[key], [o.value]: e.target.value } })} />
            {hideable ? (
              <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" className={check} disabled={locked || o.value === "backlog" || o.value === "done"} checked={!hidden.includes(o.value)}
                onChange={(e) => setDraft({ ...draft, hiddenTaskStatuses: e.target.checked ? hidden.filter((h) => h !== o.value) : [...hidden, o.value] })} />Shown</label>
            ) : <span />}
          </div>
        ))}
      </div>
    </Card>
  );
  return (
    <>
      <p className="mb-3 text-sm text-muted">Rename stages, priorities and severities, or hide task board columns. The underlying stages and bug transition rules are fixed. Projects can override task stages in their own settings.</p>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {group("Task workflow", "taskLabels", TASK_STATUSES, true)}
        {group("Bug workflow", "bugLabels", BUG_STATUSES)}
        {group("Task priorities", "priorityLabels", TASK_PRIORITIES)}
        {group("Bug severities", "severityLabels", SEVERITIES)}
      </div>
      <div className="mt-4 flex justify-end"><Button variant="primary" disabled={busy || locked} onClick={() => void save({ ...ws.workspace.settings, workflow: draft }, "Workflow saved")}>Save workflow settings</Button></div>
    </>
  );
}

export function WorkspaceNotifications() {
  const { ws, save, busy, locked } = useWorkspaceSettings();
  const muted = ws.workspace.settings.muted_notifications ?? [];
  return (
    <Card title="Notifications in this workspace" className="max-w-xl">
      <p className="mb-3 text-sm text-muted">Turning one off stops it for every member of this workspace.</p>
      <div className="space-y-2">
        {NOTIFICATION_TYPES.map((t) => (
          <label key={t.value} className="flex items-center gap-2 text-sm">
            <input type="checkbox" className={check} disabled={busy || locked} checked={!muted.includes(t.value)}
              onChange={(e) => void save({ ...ws.workspace.settings, muted_notifications: e.target.checked ? muted.filter((m) => m !== t.value) : [...muted, t.value] }, "Saved")} />{t.label}
          </label>
        ))}
      </div>
    </Card>
  );
}

export function ProjectSettingsList() {
  const { ws } = useLookups();
  return (
    <Card title="Project settings" flush className="max-w-2xl">
      <ul className="divide-y divide-line">
        {ws.projects.map((p) => <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm"><span>{p.name} <span className="text-muted">({p.key})</span></span><Link className="font-medium text-accent-text hover:underline" href={`/w/${ws.workspace.id}/projects/${p.id}?tab=settings`}>Configure</Link></li>)}
        {ws.projects.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted">No projects yet.</li>}
      </ul>
    </Card>
  );
}
