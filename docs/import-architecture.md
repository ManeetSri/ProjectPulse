# Import and restore architecture (design, not yet implemented)

ProjectPulse exports are designed so a workspace can be rebuilt in another ProjectPulse instance or moved to another system. **Restoring or importing a whole workspace is not implemented**; this describes how to add it safely. (Tasks can be imported from CSV: see `import_tasks`, which runs under the caller's own permissions.)

## Input

`export.json` (also inside ZIP exports): `schema_version`, `workspace_id`, `options`, `schema` (columns and relationships per table) and `data`. ZIP exports add `attachments/<attachment id>/<original name>`.

## Pipeline

1. **Upload** the archive to a private `imports` bucket; create an `import_jobs` row (requires `workspace.export`-level authority in the target workspace).
2. **Validate** without writing: schema version supported, every foreign key resolves inside the file, row and size limits, file types pass the upload rules. Produce a report.
3. **Map people.** Match `members[].email` to existing accounts; unmatched people become invitations. Authorship columns for unmatched people stay null with the original name kept in an import note. Passwords and sessions are never part of an export.
4. **Choose identity mode.**
   - *Restore* (empty target, same instance or fresh one): keep original UUIDs.
   - *Copy* (workspace still exists): generate new UUIDs through a mapping table and rewrite every reference listed in `schema.tables[*].relationships`.
5. **Write in dependency order**, in one transaction per project: workspace settings → members → projects → project_members → sprints → tasks → bugs → meetings → participants → comments, notes, action items → status history → attachments metadata.
6. **Files**: upload through `begin_upload` / `finalize_upload`, verifying size against metadata.
7. **Finish**: set per-project `task_seq` / `bug_seq` to the highest imported number, record `import.completed` in the audit log, keep the original `audit_logs` and `activity_logs` as read-only archive tables (live history must not be forgeable).

## Database support needed

A `security definer` function `import_batch(job, table, rows)` that checks authority, forces `workspace_id` to the target, rejects references outside the job's mapping, and runs with guards that preserve original timestamps and numbers (`app.bypass`). It must never accept `workspace_id`, role escalation to a rank above the importer, or `owner` roles from the file.

## Using the data elsewhere

CSV files are UTF-8 with stable column names; join on the UUID columns described in `schema.json`. Cells that began with `= + - @` carry a leading apostrophe.
