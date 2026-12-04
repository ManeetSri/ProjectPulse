/**
 * Turns a reviewed proposal into the rows a person is about to save. Pure; the database still
 * checks every one of them against that person's permissions.
 */
import type { Proposal } from "./features";

type Item = Record<string, string>;
export const items = (p: Proposal, key: string) => (Array.isArray(p[key]) ? (p[key] as Item[]) : []);
export const lines = (p: Proposal, key: string) => (Array.isArray(p[key]) ? (p[key] as string[]).filter(Boolean) : []);
export const str = (v: unknown, max = 20_000) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T) => (allowed.includes(v as T) ? (v as T) : fallback);
const PRIORITIES = ["low", "medium", "high", "critical"] as const;

export const requirementRows = (list: Item[], projectId: string, kind: "functional" | "non_functional" | "business" = "functional") =>
  list.map((r) => ({
    project_id: projectId, title: str(r.title, 200), kind: pick(r.kind, ["functional", "non_functional", "business"], kind),
    description: str(r.description, 10_000), user_story: str(r.user_story, 2000), acceptance_criteria: str(r.acceptance_criteria, 10_000),
    priority: pick(r.priority, PRIORITIES, "medium"),
  })).filter((r) => r.title.length >= 3);

export const taskRows = (list: Item[], projectId: string, type?: "epic", parents: Record<string, string> = {}) =>
  list.map((t) => ({
    project_id: projectId, title: str(t.title, 200), type: type ?? pick(t.type, ["task", "story", "epic", "chore"], "task"),
    description: str(t.description), priority: pick(t.priority, PRIORITIES, "medium"),
    parent_id: (t.epic && parents[t.epic.trim().toLowerCase()]) || null,
  })).filter((t) => t.title.length >= 2);

export const testCaseRows = (list: Item[], projectId: string, links: { requirementId?: string; taskId?: string; bugId?: string } = {}, kind: "positive" | "regression" = "positive") =>
  list.map((c) => ({
    project_id: projectId, title: str(c.title, 200), kind: pick(c.kind, ["positive", "negative", "edge", "regression"], kind),
    preconditions: str(c.preconditions, 4000), steps: str(c.steps, 10_000), expected_result: str(c.expected_result, 4000),
    requirement_id: links.requirementId ?? null, task_id: links.taskId ?? null, bug_id: links.bugId ?? null,
  })).filter((c) => c.title.length >= 3);

export const documentRow = (projectId: string, kind: string, title: string, body: string) =>
  ({ project_id: projectId, kind, title: str(title, 200) || "Untitled document", body: str(body, 60_000), ai_assisted: true });

export function projectKey(suggested: unknown, name: string, taken: string[] = []) {
  const clean = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^[0-9]+/, "").slice(0, 6);
  const initials = name.split(/\s+/).map((w) => w[0] ?? "").join("");
  const base = [clean(str(suggested)), clean(initials), clean(name).slice(0, 4), "PRJ"].find((k) => k.length >= 2)!;
  let key = base;
  for (let n = 2; taken.includes(key); n++) key = `${base.slice(0, 5)}${n}`;
  return key;
}

const section = (title: string, body: string | string[]) => {
  const text = Array.isArray(body) ? body.map((l) => `- ${l}`).join("\n") : body;
  return text ? `## ${title}\n\n${text}\n\n` : "";
};
export const projectBrief = (p: Proposal) =>
  [section("Business objective", str(p.business_objective)), section("Problem", str(p.problem)), section("Target users", lines(p, "users")),
    section("Key features", lines(p, "features")), section("Risks and dependencies", lines(p, "risks")), section("Suggested documentation", lines(p, "documentation"))].join("").trim();

export const workspacePlanBrief = (p: Proposal) =>
  [section("Objectives", lines(p, "objectives")), section("Project categories", lines(p, "categories")), section("Suggested team structure", lines(p, "team")),
    section("Workflow", str(p.workflow)), section("Methodology", str(p.methodology)), section("Documentation", lines(p, "documentation")),
    section("Milestones", lines(p, "milestones")), section("Risks", lines(p, "risks"))].join("").trim();

export function bugRow(p: Proposal, projectId: string, environment: string) {
  const extra = [str(p.module) && `Affected area: ${str(p.module, 200)}`, str(p.environment_note) && `Environment as described: ${str(p.environment_note, 300)}`,
    lines(p, "fix_acceptance").length ? `Acceptance criteria for a fix:\n${lines(p, "fix_acceptance").map((l) => `- ${l}`).join("\n")}` : "",
    lines(p, "tests").length ? `Test scenarios:\n${lines(p, "tests").map((l) => `- ${l}`).join("\n")}` : ""].filter(Boolean);
  return {
    project_id: projectId, kind: "bug", title: str(p.title, 160), description: [str(p.description), ...extra].filter(Boolean).join("\n\n").slice(0, 10_000),
    steps: str(p.steps, 5000), expected_result: str(p.expected, 3000), actual_result: str(p.actual, 3000), environment,
    severity: pick(p.severity, ["trivial", "minor", "major", "critical"], "minor"), priority: pick(p.priority, ["low", "medium", "high"], "medium"),
  };
}
