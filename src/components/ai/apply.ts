/**
 * What "apply" does for each feature. Every write goes through the signed-in person's own session,
 * so permissions and row level security decide it exactly as they would for a manual change.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Ids } from "@/lib/ai/context";
import type { FeatureKey, Proposal } from "@/lib/ai/features";
import { bugRow, documentRow, items, lines, projectBrief, projectKey, requirementRows, str, taskRows, testCaseRows, workspacePlanBrief } from "@/lib/ai/rows";
import { ENVIRONMENTS, REQUEST_TYPES } from "@/lib/constants";
import { addDays, todayIn } from "@/lib/format";
import { can, canp, isClient } from "@/lib/permissions";
import type { WorkspaceContext } from "@/lib/data";
import { must, mustAffect } from "../use-run";

export type Extra = { key: string; label: string; type: "text" | "date" | "select"; options?: { value: string; label: string }[]; value: string; required?: boolean };
export type ApplyContext = {
  db: SupabaseClient; ws: WorkspaceContext; projectId: string; ids: Ids; input: Record<string, string>; output: Proposal; extras: Record<string, string>;
};
export type Applied = { summary: string; href?: string };
export type Applier = {
  label: string;
  /** Asked before writing. */
  confirm: string;
  allowed: (ws: WorkspaceContext, projectId: string, ids: Ids) => boolean;
  extras?: (ws: WorkspaceContext, output: Proposal) => Extra[];
  run: (c: ApplyContext) => Promise<Applied>;
};

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const need = <T,>(rows: T[]) => { if (!rows.length) throw new Error("Nothing is selected."); return rows; };
const project = (c: ApplyContext, tab?: string) => `/w/${c.ws.workspace.id}/projects/${c.projectId}${tab ? `?tab=${tab}` : ""}`;

const saveTests = (kind: "positive" | "regression", key: string): Applier => ({
  label: "Save test cases", confirm: "The selected test cases are added to this project. None is marked as run.",
  allowed: (ws, p) => canp(ws, p, "test.manage"),
  async run(c) {
    const rows = need(testCaseRows(items(c.output, key), c.projectId, c.ids, kind));
    await must(c.db.from("test_cases").insert(rows));
    return { summary: count(rows.length, "test case"), href: project(c, "tests") };
  },
});

export const APPLIERS: Partial<Record<FeatureKey, Applier>> = {
  requirements_draft: {
    label: "Save as draft requirements", confirm: "The selected requirements are added as drafts. Nothing is approved.",
    allowed: (ws, p) => canp(ws, p, "requirement.manage"),
    async run(c) {
      const rows = need(requirementRows(items(c.output, "requirements"), c.projectId));
      await must(c.db.from("requirements").insert(rows));
      return { summary: count(rows.length, "draft requirement"), href: project(c, "requirements") };
    },
  },
  requirement_refine: {
    label: "Replace the requirement text", confirm: "The title, description, user story and acceptance criteria are replaced with this text.",
    allowed: (ws, p, ids) => !!ids.requirementId && canp(ws, p, "requirement.manage"),
    async run(c) {
      const o = c.output;
      await mustAffect(c.db.from("requirements").update({ title: str(o.title, 200), description: str(o.description, 10_000), user_story: str(o.user_story, 2000), acceptance_criteria: str(o.acceptance_criteria, 10_000) })
        .eq("id", c.ids.requirementId!).select("id"));
      return { summary: "an improved requirement" };
    },
  },
  breakdown: {
    label: "Add to the backlog", confirm: "The selected items are created in the backlog. Nobody is assigned and no sprint changes.",
    allowed: (ws, p) => canp(ws, p, "task.create"),
    async run(c) {
      const rows = need(taskRows(items(c.output, "items"), c.projectId));
      await must(c.db.from("tasks").insert(rows));
      return { summary: count(rows.length, "backlog item"), href: `/w/${c.ws.workspace.id}/backlog?project=${c.projectId}` };
    },
  },
  sprint_plan: {
    label: "Create planned sprint", confirm: "A planned sprint is created and the selected backlog items are moved into it. It is not started.",
    allowed: (ws, p) => canp(ws, p, "sprint.manage"),
    extras: (ws) => {
      const today = todayIn(ws.profile.timezone);
      return [{ key: "start_date", label: "Start date", type: "date", value: today, required: true }, { key: "end_date", label: "End date", type: "date", value: addDays(today, 13), required: true }];
    },
    async run(c) {
      const sprint = await must<{ id: string }>(c.db.from("sprints").insert({
        workspace_id: c.ws.workspace.id, project_id: c.projectId, name: str(c.output.name, 80) || "Next sprint", goal: str(c.output.goal, 1000),
        start_date: c.extras.start_date, end_date: c.extras.end_date,
      }).select("id").single());
      const keys = items(c.output, "picks").map((p) => str(p.key, 40).toUpperCase()).filter(Boolean);
      // Only unfinished work that is in no sprint yet is moved; nothing is taken from another sprint.
      const moved = keys.length && canp(c.ws, c.projectId, "task.update_any")
        ? await must<unknown[]>(c.db.from("tasks").update({ sprint_id: sprint.id }).eq("project_id", c.projectId).in("key", keys).is("sprint_id", null).neq("status", "done").select("id"))
        : [];
      return { summary: `a planned sprint with ${count(moved.length, "item")}`, href: `/w/${c.ws.workspace.id}/sprints` };
    },
  },
  bug_draft: {
    label: "Report this bug", confirm: "The bug is reported on this project with the text shown.",
    allowed: (ws, p) => canp(ws, p, "bug.create"),
    extras: () => [{ key: "environment", label: "Environment", type: "select", value: "web", options: ENVIRONMENTS.map((e) => ({ value: e.value, label: e.label })) }],
    async run(c) {
      const row = bugRow(c.output, c.projectId, c.extras.environment);
      const stated = isClient(c.ws) ? { reporter_priority: row.priority } : {};
      const bug = await must<{ id: string; key: string }>(c.db.from("bugs").insert({ ...row, ...stated }).select("id, key").single());
      return { summary: `bug ${bug.key}`, href: `/w/${c.ws.workspace.id}/bugs/${bug.id}` };
    },
  },
  bug_analysis: { ...saveTests("regression", "regression"), label: "Save regression tests" },
  test_cases: saveTests("positive", "cases"),
  report: {
    label: "Save as a document", confirm: "The report is saved to this project's documents. Clients do not see it unless it is shared.",
    allowed: (ws, p) => canp(ws, p, "document.manage"),
    async run(c) {
      await must(c.db.from("documents").insert(documentRow(c.projectId, c.input.kind || "note", str(c.output.title, 200), str(c.output.body, 60_000))));
      return { summary: "a document", href: project(c, "documents") };
    },
  },
  request_improve: {
    label: "Send as a request", confirm: "The request is sent to the project's reviewers.",
    allowed: (ws, p) => canp(ws, p, "client_request.create"),
    extras: () => [{ key: "type", label: "What is it about?", type: "select", value: "feature", options: REQUEST_TYPES.filter((t) => (t.value as string) !== "sprint").map((t) => ({ value: t.value, label: t.label })) }],
    async run(c) {
      const id = await must<string>(c.db.rpc("submit_client_request", { p_project: c.projectId, p_type: c.extras.type, p_title: str(c.output.title, 160), p_description: str(c.output.description, 5000) }));
      return { summary: "a request", href: `/w/${c.ws.workspace.id}/requests/${id}` };
    },
  },
  project_proposal: {
    label: "Create the project", confirm: "A new project is created with the selected requirements, backlog, milestones and a brief. Nobody else is added to it.",
    allowed: (ws) => can(ws, "project.create"),
    async run(c) {
      const o = c.output;
      const name = str(o.name, 120);
      if (name.length < 2) throw new Error("Give the project a name.");
      const id = await must<string>(c.db.rpc("create_project", { p_workspace: c.ws.workspace.id, p_data: { name, key: projectKey(o.key, name, c.ws.projects.map((p) => p.key)), description: str(o.description, 5000) }, p_member_ids: [] }));
      const made: string[] = [], failed: string[] = [];
      // Each part is saved on its own, so one refusal does not lose the rest.
      const part = async (what: string, n: number, write: () => Promise<unknown>) => {
        if (!n) return;
        try { await write(); made.push(count(n, what)); } catch { failed.push(`${what}s`); }
      };
      const requirements = [...requirementRows(items(o, "functional"), id, "functional"), ...requirementRows(items(o, "non_functional").map((r) => ({ ...r, kind: "non_functional" })), id, "non_functional")];
      await part("requirement", requirements.length, () => must(c.db.from("requirements").insert(requirements)));
      const parents: Record<string, string> = {};
      const epics = taskRows(items(o, "epics"), id, "epic");
      await part("epic", epics.length, async () => {
        for (const t of await must<{ id: string; title: string }[]>(c.db.from("tasks").insert(epics).select("id, title"))) parents[t.title.toLowerCase()] = t.id;
      });
      const backlog = taskRows(items(o, "backlog"), id, undefined, parents);
      await part("backlog item", backlog.length, () => must(c.db.from("tasks").insert(backlog)));
      const milestones = items(o, "milestones").map((m) => ({ project_id: id, name: str(m.name, 120), description: str(m.description, 5000) })).filter((m) => m.name.length >= 2);
      await part("milestone", milestones.length, () => must(c.db.from("milestones").insert(milestones)));
      const brief = projectBrief(o);
      await part("project brief", brief ? 1 : 0, () => must(c.db.from("documents").insert(documentRow(id, "note", "Project brief", brief))));
      return { summary: `project ${name}${made.length ? ` with ${made.join(", ")}` : ""}${failed.length ? `. Not saved: ${failed.join(", ")}` : ""}`, href: `/w/${c.ws.workspace.id}/projects/${id}` };
    },
  },
};

/** The new-workspace plan is applied from the workspace dialog, which asks for the name. */
export async function applyWorkspacePlan(db: SupabaseClient, name: string, output: Proposal): Promise<{ workspaceId: string; summary: string }> {
  const workspaceId = await must<string>(db.rpc("create_workspace", { p_name: name, p_description: [str(output.description, 1500), lines(output, "objectives").join("; ")].filter(Boolean).join("\n\n").slice(0, 2000), p_slug: null }));
  const keys: string[] = [], failed: string[] = [];
  let first = "";
  for (const p of items(output, "projects")) {
    const title = str(p.name, 120);
    if (title.length < 2) continue;
    const key = projectKey(p.key, title, keys);
    try {
      const id = await must<string>(db.rpc("create_project", { p_workspace: workspaceId, p_data: { name: title, key, description: str(p.description, 5000) }, p_member_ids: [] }));
      keys.push(key);
      first ||= id;
    } catch { failed.push(title); }
  }
  const brief = workspacePlanBrief(output);
  if (first && brief) {
    try { await must(db.from("documents").insert(documentRow(first, "note", "Workspace plan", brief))); } catch { failed.push("the plan document"); }
  }
  return { workspaceId, summary: `a workspace with ${count(keys.length, "project")}${failed.length ? `. Not saved: ${failed.join(", ")}` : ""}` };
}
