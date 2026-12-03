const DAY = 86_400_000;
/** Server and browser disagree on September's abbreviation, which would break hydration. */
const month = (text: string) => text.replace("Sept", "Sep");

export const todayIn = (timeZone = "UTC") => {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
};

/** Date-only values ("2026-01-31") are formatted without shifting across time zones. */
export const fmtDate = (value: string | null | undefined, timeZone?: string) => {
  if (!value) return "—";
  const dateOnly = value.length === 10;
  return month(new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: dateOnly ? "UTC" : safeZone(timeZone) })
    .format(new Date(dateOnly ? `${value}T00:00:00Z` : value)));
};

export const safeZone = (tz?: string) => {
  if (!tz) return "UTC";
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return tz; } catch { return "UTC"; }
};

export const fmtDateTime = (value: string, timeZone?: string) =>
  month(new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: safeZone(timeZone) }).format(new Date(value)));

export const fmtTime = (value: string, timeZone?: string) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: safeZone(timeZone) }).format(new Date(value));

export const dateKey = (value: string, timeZone?: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: safeZone(timeZone) }).format(new Date(value));

export function timeAgo(value: string) {
  const s = Math.round((Date.now() - new Date(value).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return fmtDate(value);
}

export const addDays = (date: string, n: number) => new Date(new Date(`${date}T00:00:00Z`).getTime() + n * DAY).toISOString().slice(0, 10);

/** Offset of a time zone from UTC at a given instant, in minutes. */
function offsetMinutes(at: Date, timeZone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return Math.round((asUtc - at.getTime()) / 60000);
}

/** Interprets a wall-clock date and time in `timeZone` and returns the UTC ISO instant. */
export function zonedToUtc(date: string, time: string, timeZone: string) {
  const zone = safeZone(timeZone);
  const guess = new Date(`${date}T${time}:00Z`);
  const first = new Date(guess.getTime() - offsetMinutes(guess, zone) * 60000);
  return new Date(guess.getTime() - offsetMinutes(first, zone) * 60000).toISOString();
}

export const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
export const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : null);
export const initials = (name: string) => name.replace(/\(.*?\)/g, "").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";
