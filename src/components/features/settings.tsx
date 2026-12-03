"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BUG_STATUSES, NOTIFICATION_TYPES, SEVERITIES, TASK_PRIORITIES, TASK_STATUSES, type WorkflowSettings } from "@/lib/constants";
import { fmtDate } from "@/lib/format";
import { can, isWritable } from "@/lib/permissions";
import { enablePush, disablePush, pushConfigured, pushState } from "@/lib/push";
import { passwordSchema, profileSchema, workspaceSchema, nullable } from "@/lib/schemas";
import { supabase } from "@/lib/supabase/client";
import type { Attachment, WorkspaceSettings } from "@/lib/types";
import { putObject } from "@/lib/upload";
import { useFeedback } from "../feedback";
import { Form } from "../form";
import { THEMES, useTheme } from "../shell/theme";
import { Avatar, Button, Card, Notice } from "../ui";
import { WorkspaceLogo } from "../workspace-logo";
import { Files } from "./files";
import { friendlyError, must, mustAffect, useRun } from "../use-run";
import { useLookups } from "../workspace-context";
import { timeZones } from "../dialogs/meeting-dialog";
import { WorkspaceActions } from "../workspaces";

const check = "check";

export function ProfileSettings() {
  const { ws } = useLookups();
  const { run } = useRun();
  const p = ws.profile;
  return (
    <Card title="Profile" description="How you appear to people you work with.">
      <div className="mb-4 flex items-center gap-3 border-b border-line pb-4">
        <Avatar name={p.full_name || p.email} size={44} />
        <div className="min-w-0"><p className="truncate font-medium">{p.full_name || "Unnamed"}</p><p className="truncate text-xs text-muted">{p.email}</p></div>
      </div>
      <Form schema={profileSchema} defaults={{ full_name: p.full_name, job_title: p.job_title, timezone: p.timezone, default_workspace_id: p.default_workspace_id ?? "" }}
        fields={[
          { name: "full_name", label: "Full name", required: true, half: true },
          { name: "job_title", label: "Job title", half: true },
          { name: "timezone", label: "Time zone", type: "select", options: timeZones().some((z) => z.value === p.timezone) ? timeZones() : [{ value: p.timezone, label: p.timezone }, ...timeZones()] },
          { name: "default_workspace_id", label: "Workspace to open after sign-in", type: "select", options: [{ value: "", label: "Automatic" }, ...ws.memberships.map((m) => ({ value: m.workspace.id, label: m.workspace.name }))] },
        ]}
        onSubmit={(v) => run((db) => mustAffect(db.from("profiles").update({ ...v, default_workspace_id: nullable(v.default_workspace_id) }).eq("id", p.id).select("id")), "Profile saved")} />
      <p className="mt-3 text-xs text-muted">Your sign-in email is {p.email}. Changing it and uploading a profile picture are not supported yet.</p>
    </Card>
  );
}

export function SecuritySettings() {
  const { run, busy } = useRun();
  const router = useRouter();
  const [version, setVersion] = useState(0);
  return (
    <div className="space-y-4">
      <Card title="Change password">
        <Form key={version} schema={passwordSchema} defaults={{ password: "", confirm: "" }} submitLabel="Update password"
          fields={[{ name: "password", label: "New password", type: "password", required: true, help: "At least 8 characters." }, { name: "confirm", label: "Repeat new password", type: "password", required: true }]}
          onSubmit={async (v) => {
            if (await run(async (db) => { const { error } = await db.auth.updateUser({ password: v.password }); if (error) throw error; }, "Password updated")) setVersion(version + 1);
          }} />
      </Card>
      <Card title="Sessions" flush>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div><p className="text-[13px] font-medium">Other devices</p><p className="text-xs text-muted">End every session except this one.</p></div>
          <Button disabled={busy} onClick={() => void run(async (db) => { const { error } = await db.auth.signOut({ scope: "others" }); if (error) throw error; }, "Signed out of other devices")}>Sign out other devices</Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div><p className="text-[13px] font-medium">This device</p><p className="text-xs text-muted">Sign out of ProjectPulse here.</p></div>
          <Button variant="danger" onClick={async () => { await supabase().auth.signOut(); router.push("/login"); router.refresh(); }}>Sign out</Button>
        </div>
      </Card>
    </div>
  );
}

export function ThemeSettings() {
  const { theme, choose } = useTheme();
  return (
    <Card title="Theme" description="Applies to this device now and follows you to others.">
      <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <legend className="sr-only">Theme</legend>
        {THEMES.map((t) => (
          <label key={t.value} className={`flex cursor-pointer flex-col gap-2 rounded-lg border p-2.5 ${theme === t.value ? "border-accent ring-3 ring-accent-soft" : "border-line-strong hover:bg-hover"}`}>
            <span aria-hidden className="flex h-16 overflow-hidden rounded-md border border-line">
              {(t.value === "system" ? ["#ffffff", "#17191c"] : [t.value === "dark" ? "#17191c" : "#ffffff"]).map((bg) => (
                <span key={bg} className="flex flex-1 flex-col justify-center gap-1.5 px-3" style={{ background: bg }}>
                  <span className="h-1.5 w-2/3 rounded" style={{ background: bg === "#ffffff" ? "#16865b" : "#3ecf8e" }} />
                  <span className="h-1.5 w-full rounded" style={{ background: bg === "#ffffff" ? "#e5e7eb" : "#30343a" }} />
                </span>
              ))}
            </span>
            <span className="flex items-center gap-2 text-[13px]"><input type="radio" name="theme" className="check" checked={theme === t.value} onChange={() => choose(t.value)} /><t.icon size={14} aria-hidden />{t.label}</span>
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
    <div className="space-y-4">
      <Card title="Browser push notifications">
        {!pushConfigured ? <Notice tone="warning">Push is not set up on this deployment. Add the Firebase environment variables to enable it. In-app notifications work without it.</Notice>
          : state === "unsupported" ? <Notice tone="warning">This browser does not support web push. On iPhone and iPad, add the app to the Home Screen first.</Notice>
          : state === "blocked" ? <Notice tone="warning">Notifications are blocked for this site in your browser settings.</Notice>
          : <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-[13px]">{state === "on" ? "This device receives push notifications." : "Get notified on this device, even when the tab is closed."}</p><Button variant={state === "on" ? "secondary" : "primary"} disabled={state === "loading"} onClick={() => void toggle()}>{state === "on" ? "Turn off" : "Enable push"}</Button></div>}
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
        <p className="border-t border-line px-4 py-2 text-xs text-muted">These preferences apply to all your workspaces and save as you change them.</p>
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
    <div className="space-y-4">
      <Card title="General" description="Name, address, description and logo.">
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
            { name: "name", label: "Name", required: true, half: true, disabled: !editable },
            { name: "slug", label: "Workspace address (slug)", half: true, disabled: !editable, help: "Unique across ProjectPulse." },
            { name: "description", label: "Description", type: "textarea", disabled: !editable },
          ]}
          onSubmit={(v) => run((db) => mustAffect(db.from("workspaces").update({ ...v, slug: v.slug || w.slug }).eq("id", w.id).select("id")), "Workspace saved")} />
        <p className="mt-3 border-t border-line pt-3 text-[11px] break-all text-faint">ID {w.id} · created {fmtDate(w.created_at)} · {w.status === "archived" ? "Archived" : "Active"}</p>
      </Card>
      <Files title="Workspace documents" place={{ type: "workspace", id: w.id, projectId: null }} files={files} />
      {(can(ws, "workspace.archive") || can(ws, "workspace.delete")) && (
        <Card title="Danger zone" className="!border-danger-line">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-64"><p className="text-[13px] font-medium">{w.archived_at ? "Restore or delete" : "Archive"} {w.name}</p><p className="text-xs text-muted">{w.archived_at ? "Restore to make changes again. An owner can move an archived workspace to trash." : "Archiving makes the workspace read-only. Only roles with archive access can still open it."}</p></div>
            <WorkspaceActions workspace={{ id: w.id, name: w.name, archived: !!w.archived_at }} canArchive={can(ws, "workspace.archive")} canDelete={can(ws, "workspace.delete")} />
          </div>
        </Card>
      )}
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
            <span className="text-[13px] text-muted">{o.label}</span>
            <input aria-label={`Name for ${o.label}`} className="control" maxLength={30} placeholder={o.label} disabled={locked} value={draft[key]?.[o.value] ?? ""}
              onChange={(e) => setDraft({ ...draft, [key]: { ...draft[key], [o.value]: e.target.value } })} />
            {hideable ? (
              <label className="flex items-center gap-1.5 text-[13px]"><input type="checkbox" className={check} disabled={locked || o.value === "backlog" || o.value === "done"} checked={!hidden.includes(o.value)}
                onChange={(e) => setDraft({ ...draft, hiddenTaskStatuses: e.target.checked ? hidden.filter((h) => h !== o.value) : [...hidden, o.value] })} />Shown</label>
            ) : <span />}
          </div>
        ))}
      </div>
    </Card>
  );
  return (
    <>
      <p className="mb-3 text-[13px] text-muted">Rename stages, priorities and severities, or hide task board columns. The underlying stages and bug transition rules are fixed. Projects can override task stages in their own settings.</p>
      <div className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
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
    <Card title="Notifications in this workspace">
      <p className="mb-3 text-[13px] text-muted">Turning one off stops it for every member of this workspace.</p>
      <div className="space-y-2">
        {NOTIFICATION_TYPES.map((t) => (
          <label key={t.value} className="flex items-center gap-2 text-[13px]">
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
    <Card title="Project settings" description="Workflow names, sprint policy and archiving are set per project." flush>
      <ul className="divide-y divide-line">
        {ws.projects.map((p) => <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px]"><span>{p.name} <span className="font-mono text-[11px] text-faint">{p.key}</span></span><Link className="text-xs font-medium text-accent-text hover:underline" href={`/w/${ws.workspace.id}/projects/${p.id}?tab=settings`}>Configure</Link></li>)}
        {ws.projects.length === 0 && <li className="px-4 py-6 text-center text-[13px] text-muted">No projects yet.</li>}
      </ul>
    </Card>
  );
}
