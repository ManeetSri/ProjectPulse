/** Words and rules about meetings shared by screens and tests. Pure. */
import type { Meeting } from "./types";

export type Rule = {
  freq: "daily" | "weekly" | "monthly"; interval: number; weekdays?: number[]; monthday?: number; ordinal?: number; weekday?: number;
  until?: string; count?: number;
};

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const ORDINALS: Record<string, string> = { "1": "first", "2": "second", "3": "third", "4": "fourth", "-1": "last" };
export const DURATIONS = [15, 30, 45, 60, 90, 120, 180, 240];

const suffix = (n: number) => (n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th"));
const list = (words: string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
const day = (iso: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

export function describeRule(rule: Rule | null | undefined): string {
  if (!rule) return "Does not repeat";
  const every = rule.interval > 1 ? rule.interval : 0;
  let text = rule.freq === "daily" ? (every ? `Every ${every} days` : "Every day")
    : rule.freq === "weekly" ? `${every ? `Every ${every} weeks` : "Every week"} on ${list((rule.weekdays ?? []).map((d) => WEEKDAYS[d - 1]))}`
    : `${every ? `Every ${every} months` : "Every month"} on the ${rule.monthday ? `${rule.monthday}${suffix(rule.monthday)}` : `${ORDINALS[String(rule.ordinal)]} ${WEEKDAYS[(rule.weekday ?? 1) - 1]}`}`;
  if (rule.count) text += `, ${rule.count} times`;
  else if (rule.until) text += `, until ${day(rule.until)}`;
  return text;
}

export const minutesOf = (m: Pick<Meeting, "starts_at" | "ends_at">) => Math.round((Date.parse(m.ends_at) - Date.parse(m.starts_at)) / 60_000);
export const durationLabel = (minutes: number) => (minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`);

export type MeetingState = { value: "scheduled" | "setting_up" | "attention" | "completed" | "cancelled"; label: string; tone: "accent" | "warning" | "danger" | "success" | "neutral" };

/** A Google meeting counts as scheduled only once its link is stored. */
export function meetingState(m: Pick<Meeting, "status" | "provider" | "sync_status" | "meeting_url">): MeetingState {
  if (m.status === "cancelled") return { value: "cancelled", label: "Cancelled", tone: "neutral" };
  if (m.status === "completed") return { value: "completed", label: "Completed", tone: "success" };
  if (m.provider === "google_meet") {
    if (m.sync_status === "failed") return { value: "attention", label: "Not sent to Google", tone: "danger" };
    if (!m.meeting_url) return { value: "setting_up", label: "Setting up", tone: "warning" };
  }
  return { value: "scheduled", label: "Scheduled", tone: "accent" };
}

/** Only a stored https link of a meeting that is going ahead can be joined. */
export const joinUrl = (m: Pick<Meeting, "status" | "meeting_url">) => (m.status === "scheduled" && m.meeting_url.startsWith("https://") ? m.meeting_url : "");

export const parseEmails = (text: string) => [...new Set(text.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean))];
