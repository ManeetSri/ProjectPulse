/**
 * Changes shown before the server's own data catches up. The lists themselves still come from
 * the server; these are laid over them and discarded when the refreshed data arrives, or when
 * the write fails, which puts the screen back as it was.
 */
export type Change = { table: string; id: string } & ({ patch: Record<string, unknown> } | { insert: Record<string, unknown> } | { remove: true });

export function applyChanges<T>(rows: T[], changes: readonly Change[], table: string, options: { accept?: (row: T) => boolean; idOf?: (row: T) => string } = {}): T[] {
  const mine = changes.filter((c) => c.table === table);
  if (mine.length === 0) return rows;
  const idOf = options.idOf ?? ((row: T) => (row as { id: string }).id);
  let list = rows;
  for (const change of mine) {
    if ("remove" in change) list = list.filter((row) => idOf(row) !== change.id);
    else if ("patch" in change) list = list.map((row) => (idOf(row) === change.id ? { ...row, ...change.patch } : row));
    else if (list.some((row) => idOf(row) === change.id)) list = list.map((row) => (idOf(row) === change.id ? { ...row, ...change.insert } : row));
    else if (options.accept?.(change.insert as T)) list = [...list, change.insert as T];
  }
  return list;
}

/** One record, as it should look now. Null once it has been removed. */
export const applyToOne = <T extends { id: string }>(row: T, changes: readonly Change[], table: string): T | null => applyChanges([row], changes, table)[0] ?? null;
