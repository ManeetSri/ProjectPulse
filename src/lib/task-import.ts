/** Turns spreadsheet rows into task rows and explains what is wrong with each. Pure. */
import { TASK_PRIORITIES, TASK_STATUSES, TASK_TYPES, type Option } from "./constants";

export const IMPORT_FIELDS = [
  ["title", "Title (required)", ["title", "name", "summary", "task"]], ["description", "Description", ["description", "details"]],
  ["type", "Type", ["type", "task type"]], ["status", "Status", ["status", "state"]], ["priority", "Priority", ["priority"]],
  ["story_points", "Effort points", ["effort points", "story points", "story_points", "points"]], ["assignee", "Assignee email", ["assignee", "assignee email", "assignee_email", "owner"]],
  ["start_date", "Start date (YYYY-MM-DD)", ["start date", "start_date"]], ["due_date", "Due date (YYYY-MM-DD)", ["due date", "due_date", "deadline"]],
  ["estimate_hours", "Estimate (hours)", ["estimate", "estimate hours", "estimate_hours", "hours"]], ["labels", "Labels", ["labels", "tags"]],
] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number][0];
export type Mapping = Partial<Record<ImportField, number>>;

export function guessMapping(headers: string[]): Mapping {
  const names = headers.map((h) => h.trim().toLowerCase());
  const out: Mapping = {};
  for (const [field, , aliases] of IMPORT_FIELDS) {
    const at = names.findIndex((n) => (aliases as readonly string[]).includes(n));
    if (at > -1) out[field] = at;
  }
  return out;
}

export type PreparedRow = { line: number; row: Record<string, unknown> | null; errors: string[]; title: string };

const choose = (options: Option[], value: string) => options.find((o) => o.value === value.toLowerCase().replace(/\s+/g, "_") || o.label.toLowerCase() === value.toLowerCase())?.value;
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

export function prepareRows(data: string[][], mapping: Mapping, people: { email: string; user_id: string }[]): PreparedRow[] {
  return data.map((cells, index) => {
    const get = (f: ImportField) => {
      const raw = mapping[f] === undefined ? "" : (cells[mapping[f]!] ?? "").trim();
      // Our own exports prefix formula-like text with an apostrophe; remove it on the way back in.
      return /^'[=+\-@]/.test(raw) ? raw.slice(1) : raw;
    };
    const errors: string[] = [];
    const title = get("title");
    if (title.length < 2 || title.length > 200) errors.push("Title needs 2 to 200 characters");
    const pick = (f: "type" | "status" | "priority", options: Option[]) => {
      const v = get(f);
      if (!v) return "";
      const found = choose(options, v);
      if (!found) errors.push(`Unknown ${f} “${v}”`);
      return found ?? "";
    };
    const type = pick("type", TASK_TYPES), status = pick("status", TASK_STATUSES), priority = pick("priority", TASK_PRIORITIES);
    const points = get("story_points");
    if (points && !/^(100|[1-9]?\d)$/.test(points)) errors.push("Effort points must be a whole number from 0 to 100");
    const hours = get("estimate_hours");
    if (hours && !/^\d{1,5}(\.\d{1,2})?$/.test(hours)) errors.push("Estimate must be a positive number of hours");
    const start = get("start_date"), due = get("due_date");
    for (const [label, v] of [["Start date", start], ["Due date", due]]) if (v && !isDate(v)) errors.push(`${label} must be YYYY-MM-DD`);
    if (isDate(start) && isDate(due) && due < start) errors.push("Due date is before the start date");
    const email = get("assignee").toLowerCase();
    const person = email ? people.find((p) => p.email.toLowerCase() === email) : undefined;
    if (email && !person) errors.push(`No assignable member has the email “${email}”`);
    const description = get("description");
    if (description.length > 20000) errors.push("Description is too long");
    const labels = [...new Set(get("labels").split(/[;,]/).map((l) => l.trim()).filter(Boolean))].slice(0, 12);
    return {
      line: index + 2, title, errors,
      row: errors.length ? null : { title, description, type, status, priority, story_points: points, estimate_hours: hours, start_date: start, due_date: due, assignee_id: person?.user_id ?? "", labels },
    };
  });
}
