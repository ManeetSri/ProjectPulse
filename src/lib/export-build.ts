/** Turns the database's export payload into portable files. Pure: no network or database access. */
import { strToU8, zipSync, type Zippable } from "fflate";
import { columnsOf, toCsv } from "./csv";

export const EXPORT_SCHEMA_VERSION = 1;
export type ExportData = Record<string, Record<string, unknown>[] | number | undefined>;
export type ExportFile = { id: string; fileName: string; bytes: Uint8Array };
type Meta = { workspaceId: string; exportId: string; exportedAt: string; options: Record<string, unknown> };

export const RELATIONS: Record<string, string> = {
  workspace: "id is the root of every other record (workspace_id).",
  role_permission_overrides: "workspace_id → workspace.id; role and permission keys.",
  retention_settings: "workspace_id → workspace.id.",
  members: "user_id identifies a person; referenced by *_id, *_by and author columns elsewhere.",
  projects: "workspace_id → workspace.id.",
  project_members: "project_id → projects.id; user_id → members.user_id.",
  sprints: "project_id → projects.id.",
  tasks: "project_id → projects.id; sprint_id → sprints.id; milestone_id → milestones.id; parent_id → tasks.id; assignee_id, reporter_id → members.user_id.",
  milestones: "project_id → projects.id.",
  task_comments: "task_id → tasks.id; author_id → members.user_id.",
  task_status_history: "task_id → tasks.id.",
  bugs: "project_id → projects.id; related_task_id → tasks.id; duplicate_of_id → bugs.id.",
  bug_comments: "bug_id → bugs.id. is_internal marks notes hidden from clients.",
  bug_status_history: "bug_id → bugs.id.",
  meetings: "project_id → projects.id (null for workspace meetings).",
  meeting_participants: "meeting_id → meetings.id; user_id → members.user_id.",
  meeting_notes: "meeting_id → meetings.id; kind is minutes or decision.",
  action_items: "meeting_id → meetings.id; assignee_id → members.user_id.",
  activity_logs: "Human-readable timeline.",
  audit_logs: "Structured change history with old_values and new_values.",
  attachments: "entity_type + entity_id name the parent record. In ZIP exports the bytes are at attachments/<id>/<file_name>.",
};

export const tablesOf = (data: ExportData) =>
  Object.entries(data).filter((e): e is [string, Record<string, unknown>[]] => Array.isArray(e[1]));

const safeName = (name: string) => name.replace(/[^\w.\- ]+/g, "_").replace(/^\.+/, "").slice(-120) || "file";

function readme(meta: Meta, counts: Record<string, number>, notes: string[]) {
  return [
    "# ProjectPulse data export", "",
    `- Workspace: ${meta.workspaceId}`, `- Export: ${meta.exportId}`, `- Created: ${meta.exportedAt}`,
    `- Schema version: ${EXPORT_SCHEMA_VERSION}`, `- Options: ${JSON.stringify(meta.options)}`, "",
    "## Conventions", "",
    "- All identifiers are the original UUIDs, so relationships can be rebuilt exactly.",
    "- Timestamps are ISO 8601 with offset; date-only fields are YYYY-MM-DD.",
    "- Records with a non-null deleted_at were in trash when exported.",
    "- CSV is UTF-8 with CRLF rows. Nested values are JSON. Text starting with = + - @ is prefixed with ' to stop spreadsheet formulas.",
    "- No passwords, sessions, tokens or keys are included.", "",
    "## Files and relationships", "",
    ...Object.entries(counts).map(([name, n]) => `- **${name}** (${n}): ${RELATIONS[name] ?? ""}`),
    ...(notes.length ? ["", "## Notes", "", ...notes.map((n) => `- ${n}`)] : []), "",
  ].join("\n");
}

export function buildExport(data: ExportData, format: "json" | "csv" | "zip", meta: Meta, files: ExportFile[] = [], notes: string[] = []) {
  const tables = tablesOf(data);
  const counts = Object.fromEntries(tables.map(([name, rows]) => [name, rows.length]));
  const omitted = typeof data._omitted_files === "number" ? data._omitted_files : 0;
  if (omitted > 0) notes = [...notes, `${omitted} file(s) restricted to other people are not listed.`];
  const schema = {
    schema_version: EXPORT_SCHEMA_VERSION,
    tables: Object.fromEntries(tables.map(([name, rows]) => [name, { columns: columnsOf(rows), relationships: RELATIONS[name] ?? "" }])),
  };
  const document = {
    schema_version: EXPORT_SCHEMA_VERSION, exported_at: meta.exportedAt, export_id: meta.exportId, workspace_id: meta.workspaceId,
    options: meta.options, notes, schema, data: Object.fromEntries(tables),
  };
  const json = () => strToU8(JSON.stringify(document, null, 2));
  if (format === "json") return { bytes: json(), fileName: "projectpulse-export.json", contentType: "application/json", counts };
  const entries: Zippable = { "README.md": strToU8(readme(meta, counts, notes)), "schema.json": strToU8(JSON.stringify(schema, null, 2)) };
  for (const [name, rows] of tables) entries[`csv/${name}.csv`] = strToU8(toCsv(rows));
  if (format === "zip") {
    entries["export.json"] = json();
    for (const f of files) entries[`attachments/${f.id}/${safeName(f.fileName)}`] = f.bytes;
  }
  return { bytes: zipSync(entries, { level: 6 }), fileName: `projectpulse-export-${format}.zip`, contentType: "application/zip", counts };
}
