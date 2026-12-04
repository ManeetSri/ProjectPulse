/**
 * Every AI workflow, described once: who may use it, what it reads, and the shape of the answer.
 * The same description builds the provider's schema, checks the answer and draws the review form.
 * Shared by server and browser. Pure.
 */
import { z } from "zod";
import type { Permission } from "../permissions";

export type Block =
  | { key: string; label: string; kind: "text" | "long" | "list" | "markdown" }
  | { key: string; label: string; kind: "choice"; choices: string[] }
  | { key: string; label: string; kind: "items"; item: Block[]; select?: boolean };

export type Input = { key: string; label: string; kind: "text" | "long" | "select"; required?: boolean; placeholder?: string; options?: [string, string][] };

export type Feature = {
  title: string;
  /** "new_workspace" has no workspace yet. */
  scope: "new_workspace" | "workspace" | "project";
  /** All of these on the project (or workspace). */
  needs: Permission[];
  inputs: Input[];
  blocks: Block[];
  task: string;
};

const text = (key: string, label: string): Block => ({ key, label, kind: "text" });
const long = (key: string, label: string): Block => ({ key, label, kind: "long" });
const list = (key: string, label: string): Block => ({ key, label, kind: "list" });
const markdown = (key: string, label: string): Block => ({ key, label, kind: "markdown" });
const choice = (key: string, label: string, choices: string[]): Block => ({ key, label, kind: "choice", choices });
const items = (key: string, label: string, item: Block[], select = true): Block => ({ key, label, kind: "items", item, select });

const PRIORITY = choice("priority", "Priority", ["medium", "low", "high", "critical"]);
const idea = (label: string, placeholder: string): Input => ({ key: "idea", label, kind: "long", required: true, placeholder });
const focus: Input = { key: "idea", label: "Anything to focus on? (optional)", kind: "long" };
const STORY = 'User stories read exactly "As a [user], I want [capability], so that [benefit]." Acceptance criteria are short, testable statements, one per line.';

export const REPORT_KINDS: [string, string][] = [
  ["status", "Project status summary"], ["sprint", "Sprint summary"], ["retrospective", "Sprint retrospective"], ["release_notes", "Release notes"],
  ["requirements", "Requirements document"], ["meeting", "Meeting summary"], ["bug_analysis", "Bug analysis summary"], ["qa", "QA report"],
  ["risk", "Risk summary"], ["stakeholder", "Stakeholder update"], ["handover", "Project handover"],
];

export const FEATURES = {
  workspace_plan: {
    title: "Plan a new workspace", scope: "new_workspace", needs: [], inputs: [idea("Describe the team and what it is building", "A workspace for our product team building a healthcare appointment booking app.")],
    blocks: [long("description", "Workspace description"), list("objectives", "Business objectives"), list("categories", "Project categories"),
      items("projects", "Suggested first projects", [text("name", "Name"), text("key", "Key (2-6 letters)"), long("description", "Description")]),
      list("team", "Suggested team structure"), long("workflow", "Initial workflow"), text("methodology", "Development methodology"),
      list("documentation", "Suggested documentation"), list("milestones", "Initial milestones"), list("risks", "Potential risks")],
    task: "Propose how to set up a workspace for the described team. Suggest at most 4 projects. Name team roles only, never people.",
  },
  project_proposal: {
    title: "Draft a project", scope: "workspace", needs: ["project.create"], inputs: [idea("Describe the product or idea", "A mobile app that lets parents follow their children's daily learning activities.")],
    blocks: [text("name", "Project name"), text("key", "Key (2-6 letters)"), long("description", "Description"), long("business_objective", "Business objective"), long("problem", "Problem statement"),
      list("users", "Target users"), list("features", "Key features"),
      items("functional", "Functional requirements", [text("title", "Title"), long("description", "Description"), long("user_story", "User story"), long("acceptance_criteria", "Acceptance criteria"), PRIORITY]),
      items("non_functional", "Non-functional requirements", [text("title", "Title"), long("description", "Description"), long("acceptance_criteria", "Acceptance criteria"), PRIORITY]),
      items("epics", "Epics", [text("title", "Title"), long("description", "Description"), PRIORITY]),
      items("backlog", "Initial backlog: stories and tasks", [text("title", "Title"), choice("type", "Type", ["story", "task"]), long("description", "Description and acceptance criteria"), text("epic", "Epic title"), PRIORITY]),
      items("milestones", "Milestones", [text("name", "Name"), long("description", "Description")]),
      list("risks", "Risks and dependencies"), list("documentation", "Suggested documentation")],
    task: `Turn the idea into a project proposal. Keep lists focused: at most 12 functional requirements, 6 non-functional, 6 epics, 20 backlog items. ${STORY}`,
  },
  requirements_draft: {
    title: "Draft requirements", scope: "project", needs: ["requirement.manage"], inputs: [idea("Describe the idea or need", "Patients should be able to move an appointment without phoning.")],
    blocks: [items("requirements", "Requirements", [text("title", "Title"), choice("kind", "Kind", ["functional", "non_functional", "business"]), long("description", "Description"), long("user_story", "User story"), long("acceptance_criteria", "Acceptance criteria"), PRIORITY])],
    task: `Write requirements for the need, not repeating any that already exist. ${STORY}`,
  },
  requirement_refine: {
    title: "Improve a requirement", scope: "project", needs: ["requirement.manage"], inputs: [focus],
    blocks: [text("title", "Title"), long("description", "Description"), long("user_story", "User story"), long("acceptance_criteria", "Acceptance criteria"), list("notes", "What changed and why")],
    task: `Improve the clarity and testability of the focused requirement without changing its intent. ${STORY}`,
  },
  requirements_review: {
    title: "Check the requirements", scope: "project", needs: ["requirement.view", "internal.view"], inputs: [focus],
    blocks: [long("summary", "Summary"), list("duplicates", "Possible duplicates"), list("missing", "Possibly missing"), list("dependencies", "Likely dependencies"), list("quality", "Quality problems")],
    task: "Review the project's requirements. Refer to them by their numbers. These are suggestions for a person to judge.",
  },
  breakdown: {
    title: "Break into backlog items", scope: "project", needs: ["task.create"], inputs: [focus],
    blocks: [items("items", "Backlog items", [text("title", "Title"), choice("type", "Type", ["task", "story", "epic", "chore"]), long("description", "Description and acceptance criteria"), PRIORITY])],
    task: `Break the focused requirement or the described need into backlog items, not repeating existing ones. ${STORY}`,
  },
  sprint_plan: {
    title: "Suggest a sprint", scope: "project", needs: ["sprint.manage"], inputs: [focus],
    blocks: [text("name", "Sprint name"), long("goal", "Sprint goal"), items("picks", "Suggested backlog items, in priority order", [text("key", "Item key"), long("reason", "Why")]),
      list("dependencies", "Dependencies"), list("overload", "Signs the sprint may be overloaded"), list("blockers", "Blockers"), list("missing", "Information that is missing")],
    task: "Suggest the next sprint from the backlog. Use only item keys that appear in the data. Never invent capacity, estimates or availability; list them under missing information when absent.",
  },
  bug_draft: {
    title: "Draft a bug report", scope: "project", needs: ["bug.create"], inputs: [idea("What went wrong?", "When I tap Pay the screen goes blank on my phone.")],
    blocks: [text("title", "Title"), long("description", "Description"), long("steps", "Steps to reproduce"), long("expected", "Expected result"), long("actual", "Actual result"), text("environment_note", "Environment, if stated"),
      choice("severity", "Suggested severity", ["minor", "trivial", "major", "critical"]), choice("priority", "Suggested priority", ["medium", "low", "high"]),
      text("module", "Affected area"), list("fix_acceptance", "Acceptance criteria for the fix"), list("tests", "Test scenarios"), list("missing", "Details worth adding")],
    task: "Structure the described problem as a bug report. Do not invent steps, devices or messages that were not described; list them as missing. Do not state a root cause.",
  },
  bug_analysis: {
    title: "Analyse a bug", scope: "project", needs: ["internal.view"], inputs: [focus],
    blocks: [long("summary", "Summary"), list("similar", "Possibly related or duplicate reports"), list("questions", "Questions to investigate"), list("hypotheses", "Unconfirmed possible causes"),
      items("regression", "Regression test cases", [text("title", "Title"), long("steps", "Steps"), long("expected_result", "Expected result")])],
    task: "Analyse the focused bug. Anything about causes is an unconfirmed suggestion and must be worded as one.",
  },
  test_cases: {
    title: "Generate test cases", scope: "project", needs: ["test.manage"], inputs: [focus],
    blocks: [items("cases", "Test cases", [text("title", "Title"), choice("kind", "Kind", ["positive", "negative", "edge", "regression"]), long("preconditions", "Preconditions"), long("steps", "Steps"), long("expected_result", "Expected result")]),
      list("gaps", "Not covered, or unclear")],
    task: "Write test cases for the focused item or described behaviour: positive, negative and edge cases, and regression cases for a bug. Never state that a test passed or failed.",
  },
  coverage_gaps: {
    title: "Find test coverage gaps", scope: "project", needs: ["test.view", "internal.view"], inputs: [focus],
    blocks: [long("summary", "Summary"), list("gaps", "Requirements or behaviour without tests"), list("suggestions", "Suggested next tests")],
    task: "Compare requirements, bugs and existing test cases and report what is not covered. Report results only as recorded.",
  },
  report: {
    title: "Write a report", scope: "project", needs: ["document.manage"], inputs: [{ key: "kind", label: "Report", kind: "select", required: true, options: REPORT_KINDS }, focus],
    blocks: [text("title", "Title"), markdown("body", "Report"), list("missing", "Information that was not available")],
    task: "Write the requested report in plain Markdown from the project data only. Where something is not recorded, say so in the report and list it. Do not invent progress, dates, names or results.",
  },
  progress: {
    title: "Explain the progress", scope: "project", needs: ["project.view"], inputs: [focus],
    blocks: [markdown("answer", "Summary"), list("missing", "Not shown to you or not recorded")],
    task: "Explain in plain language where the project stands, using only what is in the data.",
  },
  task_help: {
    title: "Explain this task", scope: "project", needs: ["internal.view"], inputs: [focus],
    blocks: [long("explanation", "What is being asked"), list("approach", "Suggested approach"), list("questions", "Open questions"), list("risks", "Risks"), list("tests", "How to check it")],
    task: "Help a developer understand the focused task and suggest how to implement it. Say what you cannot know about the code.",
  },
  request_improve: {
    title: "Improve my request", scope: "project", needs: ["client_request.create"], inputs: [idea("Your request, in your own words", "We need the export to include last year as well.")],
    blocks: [text("title", "Title"), long("description", "Request"), list("questions", "Details worth adding")],
    task: "Rewrite the request clearly and politely without adding commitments or requirements the person did not state.",
  },
  ask: {
    title: "Ask about this project", scope: "project", needs: ["project.view"], inputs: [{ key: "idea", label: "Your question", kind: "long", required: true, placeholder: "What is blocking the current sprint?" }],
    blocks: [markdown("answer", "Answer"), list("missing", "What the data does not say"), list("next_steps", "Suggested next steps")],
    task: "Answer the question from the project data only. Say when the data does not answer it.",
  },
} as const satisfies Record<string, Feature>;

export type FeatureKey = keyof typeof FEATURES;
export const isFeature = (key: string): key is FeatureKey => Object.hasOwn(FEATURES, key);
export const featureOf = (key: FeatureKey): Feature => FEATURES[key] as Feature;

const MAX = { text: 300, long: 6000, markdown: 20000, list: 30, items: 30 };
const string = (limit: number) => z.string().catch("").transform((s) => s.trim().slice(0, limit));

function shape(block: Block): z.ZodType {
  if (block.kind === "list") return z.array(string(1000)).catch([]).transform((a) => a.filter(Boolean).slice(0, MAX.list));
  if (block.kind === "choice") return z.string().transform((s) => s.trim().toLowerCase().replace(/[\s-]+/g, "_")).pipe(z.enum(block.choices as [string, ...string[]])).catch(block.choices[0]);
  if (block.kind === "items") return z.array(object(block.item)).catch([]).transform((a) => a.filter((x) => Object.values(x).some((v) => typeof v === "string" && v)).slice(0, MAX.items));
  return string(MAX[block.kind]);
}
const object = (blocks: readonly Block[]) => z.object(Object.fromEntries(blocks.map((b) => [b.key, shape(b)])));

function jsonOf(block: Block): object {
  if (block.kind === "list") return { type: "array", items: { type: "string" } };
  if (block.kind === "choice") return { type: "string", enum: block.choices };
  if (block.kind === "items") return { type: "array", items: jsonSchema(block.item) };
  return { type: "string", description: block.label };
}
export const jsonSchema = (blocks: readonly Block[]): object => ({ type: "object", properties: Object.fromEntries(blocks.map((b) => [b.key, jsonOf(b)])), required: blocks.map((b) => b.key) });

export type Proposal = Record<string, unknown>;

/** The model's answer, accepted only in the expected shape and with something in it. */
export function parseProposal(feature: FeatureKey, answer: string): Proposal | null {
  const body = answer.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let raw: unknown;
  try { raw = JSON.parse(body); } catch { return null; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const blocks = featureOf(feature).blocks;
  if (!blocks.some((b) => b.key in (raw as object))) return null;
  const parsed = object(blocks).safeParse(Object.fromEntries(blocks.map((b) => [b.key, (raw as Proposal)[b.key] ?? (b.kind === "list" || b.kind === "items" ? [] : "")])));
  if (!parsed.success) return null;
  const out = parsed.data as Proposal;
  return blocks.some((b) => b.kind !== "choice" && (Array.isArray(out[b.key]) ? (out[b.key] as unknown[]).length : out[b.key])) ? out : null;
}
