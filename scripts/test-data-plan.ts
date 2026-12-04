/**
 * Decides what counts as test data. Only explicit markers qualify: the demo flag, the demo email
 * domain, a workspace the owner names, or a stored file whose workspace no longer exists. Age and
 * wording are never evidence. Pure.
 */
import { createHash } from "node:crypto";

export type PlanInput = {
  demoDomain: string;
  users: { id: string; email: string }[];
  workspaces: { id: string; name: string; owner_id: string; is_demo: boolean }[];
  members: { workspace_id: string; user_id: string }[];
  files: { bucket: string; path: string }[];
  /** Workspaces the person running the tool has identified as test workspaces. */
  named: string[];
  /** For an installation that is not live yet: every workspace, account and stored file. */
  everything?: boolean;
};

export type Plan = {
  workspaces: { id: string; name: string; reason: string }[];
  users: { id: string; email: string; reason: string }[];
  files: { bucket: string; path: string; reason: string }[];
  retained: { workspaces: { id: string; name: string }[]; users: number; files: number };
  warnings: string[];
  /** Changes whenever the list above changes, so approval always refers to what was shown. */
  code: string;
};

const WORKSPACE_FOLDER = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Buckets whose first folder is a workspace id. */
const BY_WORKSPACE = ["attachments", "workspace-assets", "project-attachments", "task-attachments", "bug-attachments", "meeting-attachments", "exports"];

const sealed = (workspaces: Plan["workspaces"], users: Plan["users"], files: Plan["files"]) =>
  createHash("sha256").update(JSON.stringify([workspaces.map((w) => w.id).sort(), users.map((u) => u.id).sort(), files.map((f) => `${f.bucket}/${f.path}`).sort()])).digest("hex").slice(0, 10);

export function planReset(input: PlanInput): Plan {
  if (input.everything) {
    const reason = "full flush";
    const workspaces = input.workspaces.map(({ id, name }) => ({ id, name, reason }));
    const users = input.users.map(({ id, email }) => ({ id, email, reason }));
    const files = input.files.map((f) => ({ ...f, reason }));
    return {
      workspaces, users, files, retained: { workspaces: [], users: 0, files: 0 }, code: sealed(workspaces, users, files),
      warnings: ["This removes EVERY workspace, account and stored file, including any that are real. Use it only while nobody relies on this installation."],
    };
  }
  const warnings: string[] = [];
  const demoUsers = new Set(input.users.filter((u) => u.email.toLowerCase().endsWith(input.demoDomain)).map((u) => u.id));
  for (const id of input.named) if (!input.workspaces.some((w) => w.id === id)) warnings.push(`No workspace has the id ${id}.`);

  const workspaces: Plan["workspaces"] = [];
  for (const w of input.workspaces) {
    const reason = input.named.includes(w.id) ? "named on the command line" : w.is_demo ? "marked as demo data" : demoUsers.has(w.owner_id) ? "owned by a demo account" : "";
    if (!reason) continue;
    const real = input.members.filter((m) => m.workspace_id === w.id && !demoUsers.has(m.user_id)).length;
    if (real && !input.named.includes(w.id)) {
      warnings.push(`"${w.name}" is ${reason} but has ${real} member(s) who are not demo accounts, so it is kept. Name it with --workspace ${w.id} to include it.`);
      continue;
    }
    workspaces.push({ id: w.id, name: w.name, reason });
  }
  const going = new Set(workspaces.map((w) => w.id));
  const existing = new Set(input.workspaces.map((w) => w.id));

  const users: Plan["users"] = [];
  for (const u of input.users) {
    if (!demoUsers.has(u.id)) continue;
    const keeps = input.workspaces.filter((w) => w.owner_id === u.id && !going.has(w.id));
    if (keeps.length) warnings.push(`Demo account ${u.email} still owns a workspace that is being kept, so the account is kept.`);
    else users.push({ id: u.id, email: u.email, reason: "demo email domain" });
  }

  const files: Plan["files"] = [];
  for (const f of input.files) {
    const folder = f.path.split("/")[0];
    if (BY_WORKSPACE.includes(f.bucket) && WORKSPACE_FOLDER.test(folder)) {
      if (going.has(folder)) files.push({ ...f, reason: "belongs to a workspace being removed" });
      else if (!existing.has(folder)) files.push({ ...f, reason: "its workspace no longer exists" });
    } else if (f.bucket === "avatars" && users.some((u) => u.id === folder)) files.push({ ...f, reason: "picture of a demo account" });
  }

  return {
    workspaces, users, files, warnings, code: sealed(workspaces, users, files),
    retained: { workspaces: input.workspaces.filter((w) => !going.has(w.id)).map(({ id, name }) => ({ id, name })), users: input.users.length - users.length, files: input.files.length - files.length },
  };
}
