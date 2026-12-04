/**
 * Gathers what a request needs, using the asking person's own database session, so row level
 * security decides what can be read. Names and addresses of people are left out entirely.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FeatureKey } from "./features";
import { redact } from "./redact";

export type Ids = { requirementId?: string; taskId?: string; bugId?: string; meetingId?: string };
const BUDGET = 24_000;
const cut = (v: unknown, n: number) => (typeof v === "string" && v.length > n ? `${v.slice(0, n)}…` : v);

type Row = Record<string, unknown>;
/** Absent tables and refused rows both come back empty: context is best effort, never an error. */
async function rows(query: PromiseLike<{ data: unknown; error: unknown }>, trim: Record<string, number> = {}): Promise<Row[]> {
  const { data } = await query;
  const list = (Array.isArray(data) ? data : data ? [data] : []) as Row[];
  return list.map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null && v !== "").map(([k, v]) => [k, trim[k] ? cut(v, trim[k]) : v])));
}

export async function buildContext(db: SupabaseClient, feature: FeatureKey, workspaceId: string, projectId: string | null, ids: Ids, internal: boolean): Promise<string> {
  if (!projectId) {
    const projects = await rows(db.from("projects").select("name, status").eq("workspace_id", workspaceId).limit(40));
    return JSON.stringify({ existing_projects: projects });
  }
  const at = (table: string, columns: string) => db.from(table).select(columns).eq("project_id", projectId);
  const [project, requirements, documents, milestones] = await Promise.all([
    rows(db.from("projects").select("name, key, description, status, start_date, deadline").eq("id", projectId).maybeSingle(), { description: 2000 }),
    rows(at("requirements", "number, title, kind, status, priority, user_story, acceptance_criteria").order("number").limit(80), { user_story: 300, acceptance_criteria: 400 }),
    rows(at("documents", "title, kind, updated_at").is("archived_at", null).order("updated_at", { ascending: false }).limit(20)),
    rows(at("milestones", "name, status, due_date").limit(20)),
  ]);
  const data: Record<string, unknown> = { project: project[0] ?? {}, requirements, milestones, documents };
  if (internal) {
    const [tasks, sprints, bugs, tests, meetings] = await Promise.all([
      rows(at("tasks", "key, title, type, status, priority, estimate_hours, story_points, due_date, sprint_id").order("status").limit(150)),
      rows(at("sprints", "id, name, goal, status, start_date, end_date").order("start_date", { ascending: false }).limit(6), { goal: 400 }),
      rows(at("bugs", "key, title, severity, priority, status, reopen_count").order("created_at", { ascending: false }).limit(60)),
      rows(at("test_cases", "number, title, kind, last_result, requirement_id").is("archived_at", null).limit(80)),
      rows(at("meetings", "id, title, meeting_type, starts_at, status, agenda").order("starts_at", { ascending: false }).limit(5), { agenda: 600 }),
    ]);
    const names = new Map(sprints.map((s) => [s.id, s.name]));
    data.backlog_and_tasks = tasks.map(({ sprint_id, ...t }) => ({ ...t, sprint: names.get(sprint_id) }));
    data.sprints = sprints.map((s) => ({ ...s, id: undefined }));
    data.bugs = bugs;
    data.test_cases = tests.map(({ requirement_id, ...t }) => ({ ...t, covers_a_requirement: !!requirement_id }));
    data.recent_meetings = meetings.map((m) => ({ ...m, id: undefined }));
    if (feature === "report" && meetings.length) {
      data.meeting_records = await rows(db.from("meeting_notes").select("kind, body, created_at").in("meeting_id", meetings.map((m) => m.id as string)).order("created_at", { ascending: false }).limit(20), { body: 800 });
    }
  } else {
    // What a client may see: shared tasks and shared milestones, as the database already limits them.
    data.shared_work = await rows(db.rpc("client_tasks", { p_project: projectId }));
    data.progress = await rows(db.rpc("client_milestones", { p_project: projectId }));
    data.bug_reports = await rows(at("bugs", "key, title, status").order("created_at", { ascending: false }).limit(30));
  }
  const focus: Record<string, unknown> = {};
  if (ids.requirementId) focus.requirement = (await rows(at("requirements", "number, title, kind, status, priority, description, user_story, acceptance_criteria").eq("id", ids.requirementId), { description: 4000, acceptance_criteria: 4000 }))[0];
  if (ids.taskId && internal) focus.task = (await rows(at("tasks", "key, title, type, status, priority, description, estimate_hours, story_points, due_date").eq("id", ids.taskId), { description: 5000 }))[0];
  if (ids.bugId) {
    focus.bug = (await rows(at("bugs", "key, title, status, severity, priority, environment, app_version, description, steps, expected_result, actual_result").eq("id", ids.bugId), { description: 3000, steps: 3000 }))[0];
    if (focus.bug) focus.bug_discussion = await rows(at("bug_comments", "body, created_at").eq("bug_id", ids.bugId).order("created_at").limit(20), { body: 500 });
  }
  if (ids.meetingId && internal) {
    focus.meeting = (await rows(at("meetings", "title, meeting_type, starts_at, status, agenda, description").eq("id", ids.meetingId), { agenda: 3000 }))[0];
    focus.meeting_records = await rows(db.from("meeting_notes").select("kind, body").eq("meeting_id", ids.meetingId), { body: 3000 });
    focus.action_items = await rows(db.from("action_items").select("title, status, due_date").eq("meeting_id", ids.meetingId));
  }
  // The focused record comes first so it survives when the rest has to be cut.
  const text = redact(JSON.stringify(Object.keys(focus).length ? { focus, ...data } : data));
  return text.length > BUDGET ? `${text.slice(0, BUDGET)}…(cut)` : text;
}
