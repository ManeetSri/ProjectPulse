/** The dashboard's reporting period. Pure, so its edge cases can be tested. */
import { addDays } from "./format";

export const PERIODS = [7, 30, 90] as const;
export type Range = { since: string; until: string; period: number | null; days: number };
export type SavedRange = { period?: number; from?: string; to?: string };

export const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
const span = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/** Why a pair of dates cannot be used, or null when it can. `today` is in the viewer's time zone. */
export function rangeError(from: string, to: string, today: string) {
  if (!isDay(from) || !isDay(to)) return "Choose both a start and an end date";
  if (from > to) return "The start date is after the end date";
  if (from > today) return "The range starts in the future";
  if (span(from, to) > 731) return "Choose a range of two years or less";
  return null;
}

function resolve(choice: SavedRange | null | undefined, today: string): Range | null {
  if (!choice) return null;
  if (choice.from || choice.to) {
    if (rangeError(choice.from ?? "", choice.to ?? "", today)) return null;
    return { since: choice.from!, until: choice.to!, period: null, days: span(choice.from!, choice.to!) };
  }
  const period = PERIODS.find((p) => p === Number(choice.period));
  return period ? { since: addDays(today, -(period - 1)), until: today, period, days: period } : null;
}

/** The address bar wins over the saved choice; anything unusable falls back to 30 days. */
export function dashboardRange(url: { period?: string; from?: string; to?: string }, saved: SavedRange | null | undefined, today: string) {
  const asked = url.from || url.to ? { from: url.from, to: url.to } : url.period ? { period: Number(url.period) } : null;
  const range = resolve(asked, today) ?? (asked ? null : resolve(saved, today)) ?? resolve({ period: 30 }, today)!;
  const previous = { since: addDays(range.since, -range.days), until: addDays(range.since, -1) };
  return { ...range, previous, rejected: !!asked && !resolve(asked, today) };
}
