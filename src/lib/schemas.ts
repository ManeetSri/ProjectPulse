import { z } from "zod";

const text = (min: number, max: number, what: string) =>
  z.string().trim().min(min, min <= 1 ? `${what} is required` : `${what} needs at least ${min} characters`).max(max, `${what} is too long`);
const optional = (max: number) => z.string().trim().max(max, "Too long");
const date = z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, "Enter a valid date");
const hours = z.string().regex(/^(\d{1,5}(\.\d{1,2})?)?$/, "Enter hours as a positive number");
const email = z.string().trim().pipe(z.email("Enter a valid email address"));
const password = z.string().min(8, "Use at least 8 characters").max(72, "Use at most 72 characters");
const httpsUrl = z.string().trim().max(500).refine((v) => v === "" || /^https:\/\/\S+$/i.test(v), "Links must start with https://");

type Dates = Record<string, unknown>;
const ordered = (from: string, to: string, message: string): [(v: Dates) => boolean, { path: string[]; message: string }] =>
  [(v) => !v[from] || !v[to] || String(v[to]) >= String(v[from]), { path: [to], message }];

export const loginSchema = z.object({ email, password: z.string().min(1, "Password is required") });
export const signupSchema = z.object({ full_name: text(2, 120, "Name"), email, password, confirm: z.string().min(1, "Repeat the password") })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "Passwords do not match" });
export const changeEmailSchema = z.object({ email });
export const emailSchema = z.object({ email });
export const passwordSchema = z.object({ password, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "Passwords do not match" });

export const workspaceSchema = z.object({
  name: text(2, 80, "Name"), description: optional(1000),
  slug: z.string().trim().toLowerCase().regex(/^([a-z0-9][a-z0-9-]{1,46}[a-z0-9])?$/, "3–48 lowercase letters, digits or hyphens"),
});
const chooseRole = "Choose what this person will be";
export const inviteSchema = z.object({ email, role: z.string({ error: chooseRole }).min(1, chooseRole), level: z.string(), project_ids: z.array(z.string()) });
export const requestSchema = z.object({
  project_id: z.string().min(1, "Choose a project"), type: z.string().min(1), priority: z.string().min(1), title: optional(160), description: text(1, 5000, "Description"),
  sprint_name: optional(80), objective: optional(1000), start_date: date, end_date: date, items: optional(4000), justification: optional(4000),
}).superRefine((v, ctx) => {
  const missing = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
  if (v.type !== "sprint") { if (v.title.length < 3) missing("title", "Title needs at least 3 characters"); return; }
  if (v.sprint_name.length < 2) missing("sprint_name", "Name the sprint");
  if (!v.objective) missing("objective", "Say what it should achieve");
  if (!v.start_date) missing("start_date", "Choose a start date");
  if (!v.end_date) missing("end_date", "Choose an end date");
  else if (v.start_date && v.end_date < v.start_date) missing("end_date", "End date is before the start date");
});
export const requirementSchema = z.object({
  title: text(3, 200, "Title"), kind: z.string(), priority: z.string(), description: optional(10000), user_story: optional(2000), acceptance_criteria: optional(10000), client_visible: z.boolean(),
});
export const testCaseSchema = z.object({
  title: text(3, 200, "Title"), kind: z.string(), requirement_id: z.string(), preconditions: optional(4000), steps: optional(10000), expected_result: optional(4000),
});
export const documentSchema = z.object({ title: text(3, 200, "Title"), kind: z.string(), body: optional(60000), client_visible: z.boolean() });
export const profileSchema = z.object({ full_name: text(2, 120, "Name"), job_title: optional(120), timezone: text(1, 64, "Time zone"), default_workspace_id: z.string() });

/** A short code for task and bug numbers: "Mobile app" gives MA, "Website" gives WEB. */
export function suggestKey(name: string, taken: Iterable<string> = []): string {
  const words = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const joined = words.join("");
  let base = (words.length > 1 ? words.slice(0, 4).map((w) => w[0]).join("") : joined.slice(0, 3)).replace(/^[0-9]+/, "");
  if (base.length < 2) base = joined.replace(/^[0-9]+/, "").slice(0, 3);
  if (base.length < 2) base = "PRJ";
  const used = new Set(taken);
  let key = base;
  for (let n = 2; used.has(key); n++) key = `${base.slice(0, 6 - String(n).length)}${n}`;
  return key;
}

const projectFields = {
  name: text(2, 120, "Name"), description: optional(5000), client_name: optional(120), client_contact: optional(200), client_ids: z.array(z.string()),
  start_date: date, deadline: date, status: z.string().min(1), allow_parallel_sprints: z.boolean(), member_ids: z.array(z.string()),
};
export const projectCreateSchema = z.object({
  ...projectFields,
  // Left empty, one is made from the name.
  key: z.string().trim().toUpperCase().regex(/^([A-Z][A-Z0-9]{1,5})?$/, "2–6 letters or digits, starting with a letter"),
}).refine(...ordered("start_date", "deadline", "Deadline is before the start date"));
export const projectEditSchema = z.object(projectFields).refine(...ordered("start_date", "deadline", "Deadline is before the start date"));

const sprintFields = {
  name: text(2, 80, "Name"), goal: optional(1000),
  start_date: date.min(1, "Start date is required"), end_date: date.min(1, "End date is required"),
};
export const sprintSchema = z.object(sprintFields).refine(...ordered("start_date", "end_date", "End date is before the start date"));
/** A new sprint may cover several projects. */
export const newSprintSchema = z.object({ ...sprintFields, project_ids: z.array(z.string()).min(1, "Choose at least one project") })
  .refine(...ordered("start_date", "end_date", "End date is before the start date"));

export const taskSchema = z.object({
  project_id: z.string().min(1, "Choose a project"), title: text(2, 200, "Title"), description: optional(20000),
  sprint_id: z.string(), assignee_id: z.string(), priority: z.string(), status: z.string(),
  start_date: date, due_date: date, estimate_hours: hours, actual_hours: hours, labels: optional(300), client_visible: z.boolean(),
  type: z.string(), story_points: z.string().regex(/^(100|[1-9]?\d)?$/, "A whole number from 0 to 100"), parent_id: z.string(), milestone_id: z.string(),
}).refine(...ordered("start_date", "due_date", "Deadline is before the start date"));

export const bugSchema = z.object({
  project_id: z.string().min(1, "Choose a project"), kind: z.string(), title: text(2, 200, "Title"), description: optional(20000),
  related_task_id: z.string(), environment: z.string(), app_version: optional(60), steps: optional(10000),
  expected_result: optional(5000), actual_result: optional(5000), severity: z.string(), priority: z.string(),
  assignee_id: z.string(), client_visible: z.boolean(), reporter_priority: z.string(),
});

export const meetingSchema = z.object({
  title: text(2, 200, "Title"), meeting_type: z.string(), project_id: z.string(), description: optional(5000),
  date: date.min(1, "Date is required"), start_time: z.string().min(1, "Start time is required"), end_time: z.string().min(1, "End time is required"),
  timezone: text(1, 64, "Time zone"), meeting_url: httpsUrl, agenda: optional(10000), participants: z.array(z.string()), status: z.string(),
}).refine((v) => v.end_time > v.start_time, { path: ["end_time"], message: "End time must be after the start time" });

export const meetingRequestSchema = z.object({
  project_id: z.string().min(1, "Choose a project"), title: text(3, 160, "Title"), agenda: optional(5000), description: optional(5000),
  date: date.min(1, "Date is required"), start_time: z.string().min(1, "Time is required"), timezone: text(1, 64, "Time zone"),
  duration_minutes: z.string().min(1), priority: z.string(), suggested: z.array(z.string()),
});
export const noteSchema = z.object({ kind: z.string(), body: text(1, 20000, "Text"), shared_with_client: z.boolean() });
export const milestoneSchema = z.object({ name: text(2, 120, "Name"), description: optional(5000), due_date: date, status: z.string(), client_visible: z.boolean() });
export const actionSchema = z.object({ title: text(2, 300, "Title"), assignee_id: z.string(), due_date: date, shared_with_client: z.boolean() });

/** Empty form strings become NULL in the database. */
export const nullable = (v: string) => (v === "" ? null : v);
export const numberOrNull = (v: string) => (v === "" ? null : Number(v));
export const parseLabels = (v: string) => [...new Set(v.split(",").map((s) => s.trim()).filter(Boolean))].slice(0, 12);
