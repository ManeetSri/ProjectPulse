"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { BUG_STATUSES, NOTIFICATION_TYPES, optionOf, ROLE_RANK, ROLES, SEVERITIES, TASK_PRIORITIES, TASK_STATUSES, type WorkflowSettings } from "@/lib/constants";
import { fmtDate } from "@/lib/format";
import { can, isWritable } from "@/lib/permissions";
import { enablePush, disablePush, pushConfigured, pushState } from "@/lib/push";
import { passwordSchema, profileSchema, workspaceSchema, nullable } from "@/lib/schemas";
import { applyTheme, type Theme } from "@/lib/theme";
import type { Attachment, WorkspaceSettings } from "@/lib/types";
import { putObject } from "@/lib/upload";
import { useFeedback } from "../feedback";
import { Form } from "../form";
import { Badge, Button, Card, Notice } from "../ui";
import { WorkspaceLogo } from "../workspace-logo";
import { Files } from "./files";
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
  return { ws, save, busy, run, locked: !can(ws, "workspace.update") || !isWritable(ws) };
}

export function WorkspaceProfile({ files }: { files: Attachment[] }) {
  const { ws, run, busy } = useWorkspaceSettings();
  const { toast } = useFeedback();
  const w = ws.workspace;
  const editable = can(ws, "workspace.update") && isWritable(ws);
  const picker = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const setLogo = (path: string, message: string) => run((db) => mustAffect(db.from("workspaces").update({ logo_path: path }).eq("id", w.id).select("id")), message);
  const uploadLogo = async (file: File | undefined) => {
    if (!file) return;
    const extension = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" }[file.type];
    if (!extension || file.size > 2 * 1024 * 1024) return toast("Choose a PNG, JPG, WebP or GIF image up to 2 MB", "error");
    setUploading(true);
    try {
      const path = `${w.id}/logo/${crypto.randomUUID()}.${extension}`;
      await putObject("workspace-assets", path, file, file.type);
      await setLogo(path, "Logo updated");
    } catch (e) {
      toast(friendlyError(e), "error");
    } finally {
      setUploading(false);
      if (picker.current) picker.current.value = "";
    }
  };
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card title="Workspace profile">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <WorkspaceLogo workspace={w} size={56} />
          {editable && (
            <>
              <input ref={picker} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => void uploadLogo(e.target.files?.[0])} />
              <Button small disabled={busy || uploading} onClick={() => picker.current?.click()}>{uploading ? "Uploading…" : w.logo_path ? "Replace logo" : "Upload logo"}</Button>
              {w.logo_path && <Button small variant="ghost" disabled={busy} onClick={() => void setLogo("", "Logo removed")}>Remove</Button>}
            </>
          )}
        </div>
        <Form schema={workspaceSchema} defaults={{ name: w.name, slug: w.slug, description: w.description }}
          fields={[
            { name: "name", label: "Name", disabled: !editable },
            { name: "slug", label: "Workspace address (slug)", disabled: !editable, help: "Unique across ProjectPulse." },
            { name: "description", label: "Description", type: "textarea", disabled: !editable },
          ]}
          onSubmit={(v) => run((db) => mustAffect(db.from("workspaces").update({ ...v, slug: v.slug || w.slug }).eq("id", w.id).select("id")), "Workspace saved")} />
        <p className="mt-3 text-xs break-all text-muted">ID {w.id} · created {fmtDate(w.created_at)} · {w.status === "archived" ? "Archived" : "Active"}</p>
      </Card>
      <div className="space-y-4">
        <Files title="Workspace documents" place={{ type: "workspace", id: w.id, projectId: null }} files={files} />
        <Card title={w.archived_at ? "Restore or delete" : "Archive"}>
          <p className="mb-3 text-sm text-muted">{w.archived_at ? "Restore to make changes again. An owner can move an archived workspace to trash." : "Archiving makes the workspace read-only. Only roles with archive access can still open it."}</p>
          <WorkspaceActions workspace={{ id: w.id, name: w.name, archived: !!w.archived_at }} canArchive={can(ws, "workspace.archive")} canDelete={can(ws, "workspace.delete")} />
        </Card>
      </div>
    </div>
  );
}

export type PermissionData = {
  permissions: { key: string; category: string; description: string; min_rank: number; sort: number }[];
  defaults: { role: string; permission: string }[];
  overrides: { role: string; permission: string; allowed: boolean }[];
  projectRoles: { key: string; label: string; description: string }[];
};

export function RoleSettings({ data }: { data: PermissionData }) {
  const { ws, run, busy } = useWorkspaceSettings();
  const { confirm } = useFeedback();
  const manage = can(ws, "workspace.manage_roles") && isWritable(ws);
  const columns = ROLES.map((r) => r.value);
  const categories = [...new Set(data.permissions.map((p) => p.category))];
  const base = (role: string, permission: string) => role === "owner" || data.defaults.some((d) => d.role === role && d.permission === permission);
  const override = (role: string, permission: string) => data.overrides.find((o) => o.role === role && o.permission === permission);
  const set = (role: string, permission: string, allowed: boolean | null, message: string) =>
    run((db) => must(db.rpc("set_role_permission", { p_workspace: ws.workspace.id, p_role: role, p_permission: permission, p_allowed: allowed })), message);
  return (
    <div className="space-y-4">
      <Card title="Role permissions" flush actions={data.overrides.length > 0 && <Badge tone="warning">{data.overrides.length} customised</Badge>}>
        <p className="border-b border-line px-4 py-2.5 text-sm text-muted">
          {manage ? "Tick or untick to customise roles ranked below yours. Outlined boxes differ from the default. " : "Only people who manage roles can change these. "}
          Changes are enforced by the database and recorded in the audit log.
        </p>
        <div className="overflow-x-auto">
          <table className="table">
            <thead><tr><th>Permission</th>{ROLES.map((r) => <th key={r.value} className="!text-center">{r.label.replace("Workspace ", "")}</th>)}</tr></thead>
            {categories.map((category) => (
              <tbody key={category}>
                <tr><td colSpan={columns.length + 1} className="!bg-surface-2 text-xs font-semibold uppercase tracking-wide text-muted">{category}</td></tr>
                {data.permissions.filter((p) => p.category === category).map((p) => (
                  <tr key={p.key}>
                    <td className="min-w-64">{p.description}<span className="block font-mono text-[11px] text-muted">{p.key}</span></td>
                    {columns.map((role) => {
                      const o = override(role, p.key);
                      const on = role === "owner" || (o ? o.allowed : base(role, p.key));
                      const possible = role === "owner" || ROLE_RANK[role] >= p.min_rank;
                      const editable = manage && role !== "owner" && ROLE_RANK[role] < ROLE_RANK[ws.role] && possible && (on || can(ws, p.key));
                      return (
                        <td key={role} className="text-center">
                          {!possible ? <span className="text-muted" title="This role can never hold this permission">—</span> : (
                            <input type="checkbox" aria-label={`${optionOf(ROLES, role).label}: ${p.description}`} checked={on} disabled={!editable || busy}
                              className={`size-4 accent-[var(--accent)] ${o ? "outline-2 outline-offset-2 outline-warning" : ""}`}
                              onChange={async (e) => {
                                const next = e.target.checked;
                                if (!(await confirm({ title: `${next ? "Grant" : "Revoke"} for ${optionOf(ROLES, role).label}?`, body: `${p.description}. Applies to everyone with that role in this workspace.`, confirmLabel: next ? "Grant" : "Revoke" }))) return;
                                await set(role, p.key, next === base(role, p.key) ? null : next, "Permission updated");
                              }} />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      </Card>
      <Card title="Project roles">
        <dl className="space-y-1.5 text-sm">{data.projectRoles.map((r) => <div key={r.key} className="flex flex-wrap gap-2"><dt className="w-36 font-medium">{r.label}</dt><dd className="text-muted">{r.description}</dd></div>)}</dl>
        <p className="mt-3 text-xs text-muted">Project roles are assigned on each project&apos;s Members tab.</p>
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
