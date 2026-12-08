/** Pages that were merged into others. Old addresses, bookmarks and links keep working. */
export type Query = Record<string, string | string[] | undefined>;

export const CALENDAR_MODES = ["month", "week", "day", "agenda"] as const;
export type CalendarMode = (typeof CALENDAR_MODES)[number];

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const isDay = (value: string) => /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value) && !Number.isNaN(Date.parse(value));

/** The calendar's mode and day, from today's addresses and the older ones. */
export function calendarChoice(query: Query, today: string): { mode: CalendarMode; date: string } {
  const view = one(query.view), month = one(query.month), date = one(query.date);
  const wanted = one(query.mode) ?? (view === "agenda" ? "agenda" : undefined);
  const day = date ?? (month ? `${month}-01` : undefined);
  return { mode: CALENDAR_MODES.find((m) => m === wanted) ?? "month", date: day && isDay(day) ? day : today };
}

const address = (page: string, params: [string, string | undefined][]) => {
  const query = new URLSearchParams(params.filter((p): p is [string, string] => !!p[1])).toString();
  return query ? `${page}?${query}` : page;
};

/** Where a page that moved now lives, as an address inside the workspace. */
export function movedTo(page: "my-work" | "board" | "backlog" | "calendar", query: Query = {}): string {
  const project = one(query.project);
  if (page === "my-work") return "overview";
  if (page === "backlog") return address("tasks", [["scope", "backlog"], ["project", project]]);
  if (page === "calendar") {
    // Here "view" chose month, week, day or agenda.
    const mode = CALENDAR_MODES.find((m) => m === one(query.view));
    const date = one(query.date);
    return address("meetings", [["view", "calendar"], ["mode", mode], ["date", date && isDay(date) ? date : undefined]]);
  }
  const view = one(query.view);
  // The board once offered list layouts too.
  if (view === "table") return address("tasks", [["scope", one(query.overdue) ? "overdue" : undefined], ["project", project]]);
  if (view === "backlog") return movedTo("backlog", query);
  return address("tasks", [["layout", "board"], ["scope", view === "mine" ? "mine" : view === "sprint" ? "sprint" : undefined], ["project", project]]);
}
