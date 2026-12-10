/** Reading a long list from an API that caps every response. Kept apart so it can be tested. */

/** Kept below the API's own cap (1,000 rows by default) so a short page always means the end. */
export const PAGE = 500;
/** How many further pages are asked for at once. */
const AT_ONCE = 3;

type Result = { data: unknown; error: { message: string } | null };
export type PagedQuery = () => { order: (column: string) => { range: (from: number, to: number) => PromiseLike<Result> } };

/**
 * Reads every matching row, so anything that totals or lists records is complete. Most lists fit in
 * one request. A longer one then asks for several pages together, because each wait is a trip to a
 * distant database.
 */
export async function fetchAll<T>(query: PagedQuery): Promise<T[]> {
  const page = async (from: number) => {
    const { data, error } = await query().order("id").range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    return data as T[];
  };
  const rows = await page(0);
  if (rows.length < PAGE) return rows;
  for (let from = PAGE; ; from += AT_ONCE * PAGE) {
    for (const next of await Promise.all(Array.from({ length: AT_ONCE }, (_, i) => page(from + i * PAGE)))) {
      rows.push(...next);
      // A short page is the last one.
      if (next.length < PAGE) return rows;
    }
  }
}
