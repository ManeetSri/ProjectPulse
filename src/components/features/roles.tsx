"use client";
import { RotateCcw, SearchX } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PROJECT_ROLES, ROLE_RANK, ROLES, optionOf } from "@/lib/constants";
import { can, isWritable, type Permission } from "@/lib/permissions";
import { useFeedback } from "../feedback";
import { SearchInput, Select, Toolbar } from "../toolbar";
import { Badge, Button, Card, Empty, Status, textLink } from "../ui";
import { must, useRun } from "../use-run";
import { useLookups } from "../workspace-context";
import { ROLE_HELP } from "./members";

export type PermissionData = {
  permissions: { key: string; category: string; description: string; min_rank: number; sort: number }[];
  defaults: { role: string; permission: string }[];
  overrides: { role: string; permission: string; allowed: boolean }[];
  projectRoles: { key: string; label: string; description: string }[];
};

export function Roles({ data }: { data: PermissionData }) {
  const { ws } = useLookups();
  const { run, busy } = useRun();
  const { confirm } = useFeedback();
  const [term, setTerm] = useState("");
  const [category, setCategory] = useState("");
  const [only, setOnly] = useState("");
  const manage = can(ws, "workspace.manage_roles") && isWritable(ws);
  const categories = [...new Set(data.permissions.map((p) => p.category))];
  const base = (role: string, permission: string) => role === "owner" || data.defaults.some((d) => d.role === role && d.permission === permission);
  const override = (role: string, permission: string) => data.overrides.find((o) => o.role === role && o.permission === permission);
  const holds = (role: string, p: PermissionData["permissions"][number]) => role === "owner" || (ROLE_RANK[role] >= p.min_rank && (override(role, p.key)?.allowed ?? base(role, p.key)));
  const set = (role: string, permission: string, allowed: boolean | null, message: string) =>
    run((db) => must(db.rpc("set_role_permission", { p_workspace: ws.workspace.id, p_role: role, p_permission: permission, p_allowed: allowed })), message);
  const roles = only ? ROLES.filter((r) => r.value === only) : ROLES;
  const q = term.trim().toLowerCase();
  const shown = data.permissions.filter((p) => (!category || p.category === category) && `${p.description} ${p.key}`.toLowerCase().includes(q));

  return (
    <div className="space-y-5">
      <Card title="Workspace roles" flush>
        <div className="overflow-x-auto">
          <table className="table">
            <thead><tr><th>Role</th><th className="hidden md:table-cell">Description</th><th className="hidden lg:table-cell">Type</th><th>Members</th><th>Permissions</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {ROLES.map((r) => {
                const changed = data.overrides.filter((o) => o.role === r.value).length;
                return (
                  <tr key={r.value}>
                    <td><Status options={ROLES} value={r.value} /></td>
                    <td className="hidden w-full text-muted md:table-cell">{ROLE_HELP[r.value]}</td>
                    <td className="hidden whitespace-nowrap lg:table-cell">{changed ? <Badge tone="warning">{changed} customised</Badge> : <span className="text-muted">Built-in</span>}</td>
                    <td className="tabular-nums">{ws.members.filter((m) => m.role === r.value).length}</td>
                    <td className="whitespace-nowrap tabular-nums">{data.permissions.filter((p) => holds(r.value, p)).length} of {data.permissions.length}</td>
                    <td className="text-right whitespace-nowrap"><button type="button" className={textLink} aria-pressed={only === r.value} onClick={() => setOnly(only === r.value ? "" : r.value)}>{only === r.value ? "Show all" : "Inspect"}</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="border-t border-line px-4 py-2 text-xs text-muted">Roles are fixed; their permissions can be adjusted per workspace. <Link className={textLink} href={`/w/${ws.workspace.id}/team`}>Assign roles on the Members page</Link></p>
      </Card>

      <section aria-labelledby="matrix">
        <h2 id="matrix" className="mb-1 text-sm font-semibold">Permission matrix</h2>
        <p className="mb-3 max-w-3xl text-xs text-muted">
          {manage ? "Tick or untick to customise roles ranked below yours. Boxes with an amber outline differ from the default. " : "Only people who manage roles can change these. "}
          Changes are enforced by the database and recorded in the security history.
        </p>
        <Toolbar>
          <SearchInput value={term} onChange={setTerm} placeholder="Search permissions" />
          <Select label="Group" value={category} onChange={setCategory} options={categories.map((c) => ({ value: c, label: c.replace(/^./, (x) => x.toUpperCase()) }))} />
          <Select label="Role" value={only} onChange={setOnly} options={ROLES} />
        </Toolbar>
        {shown.length === 0 ? <div className="card"><Empty icon={SearchX} title="No permission matches" /></div> : (
          <div className="card max-h-[70dvh] overflow-auto">
            <table className="table">
              <thead className="sticky top-0 z-10"><tr><th className="!text-left">Permission</th>{roles.map((r) => <th key={r.value} className="!text-center">{r.label.replace("Workspace ", "").replace(" Engineer", "")}</th>)}</tr></thead>
              {categories.filter((c) => shown.some((p) => p.category === c)).map((c) => (
                <tbody key={c}>
                  <tr><td colSpan={roles.length + 1} className="!h-auto !bg-surface-2 !py-1.5 text-xs font-semibold capitalize">{c}</td></tr>
                  {shown.filter((p) => p.category === c).map((p) => (
                    <tr key={p.key}>
                      <td className="min-w-56">{p.description}<span className="block font-mono text-xs text-faint">{p.key}</span></td>
                      {roles.map(({ value: role }) => {
                        const o = override(role, p.key);
                        const on = holds(role, p);
                        const possible = role === "owner" || ROLE_RANK[role] >= p.min_rank;
                        const editable = manage && role !== "owner" && ROLE_RANK[role] < ROLE_RANK[ws.role] && possible && (on || can(ws, p.key as Permission));
                        return (
                          <td key={role} className="text-center">
                            {!possible ? <span className="text-faint" title="This role can never hold this permission">—<span className="sr-only">Not possible</span></span> : (
                              <label className="grid place-items-center pointer-coarse:min-w-11"><input type="checkbox" aria-label={`${optionOf(ROLES, role).label}: ${p.description}`} checked={on} disabled={!editable || busy}
                                className={`check ${o ? "outline-2 outline-offset-2 outline-warning" : ""}`}
                                onChange={async (e) => {
                                  const next = e.target.checked;
                                  if (!(await confirm({ title: `${next ? "Grant" : "Revoke"} for ${optionOf(ROLES, role).label}?`, body: `${p.description}. Applies to everyone with that role in this workspace.`, confirmLabel: next ? "Grant" : "Revoke" }))) return;
                                  await set(role, p.key, next === base(role, p.key) ? null : next, "Permission updated");
                                }} /></label>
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
        )}
        {data.overrides.length > 0 && manage && (
          <div className="card mt-3 divide-y divide-line">
            <p className="px-4 py-2 text-xs font-semibold">Customisations</p>
            {data.overrides.map((o) => (
              <div key={`${o.role}-${o.permission}`} className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm">
                <Status options={ROLES} value={o.role} /><span className="min-w-0 flex-1">{o.allowed ? "Granted" : "Revoked"} <span className="font-mono text-xs">{o.permission}</span></span>
                <Button small disabled={busy || ROLE_RANK[o.role] >= ROLE_RANK[ws.role]} onClick={() => void set(o.role, o.permission, null, "Default restored")}><RotateCcw size={12} />Use default</Button>
              </div>
            ))}
          </div>
        )}
      </section>

      <Card title="Project roles" flush>
        <dl className="divide-y divide-line">{data.projectRoles.filter((r) => PROJECT_ROLES.some((o) => o.value === r.key)).map((r) => <div key={r.key} className="flex flex-wrap gap-x-4 px-4 py-2.5 text-sm"><dt className="w-36 font-medium">{r.label}</dt><dd className="min-w-0 flex-1 basis-60 text-muted">{r.description}</dd></div>)}</dl>
        <p className="border-t border-line px-4 py-2 text-xs text-muted">A project role is set on a project&apos;s Team tab and decides what that person may do there. Without one, their workspace role applies. Only a workspace admin can make someone a project manager.</p>
      </Card>
    </div>
  );
}
