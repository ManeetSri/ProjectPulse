import { Bell, Bug, CalendarDays, CheckSquare, Inbox, ListChecks, MessageSquare, ShieldCheck, Timer, type LucideIcon } from "lucide-react";
import type { Notification, NotificationPriority } from "@/lib/types";

export type Category = "access" | "requests" | "tasks" | "bugs" | "discussion" | "meetings" | "actions" | "sprints" | "other";
export const CATEGORIES: Record<Category, { label: string; icon: LucideIcon }> = {
  access: { label: "Access & members", icon: ShieldCheck }, requests: { label: "Client requests", icon: Inbox },
  tasks: { label: "Tasks", icon: CheckSquare }, bugs: { label: "Bugs", icon: Bug }, discussion: { label: "Comments & mentions", icon: MessageSquare },
  meetings: { label: "Meetings", icon: CalendarDays }, actions: { label: "Action items", icon: ListChecks }, sprints: { label: "Sprints", icon: Timer },
  other: { label: "Other", icon: Bell },
};

export function categoryOf(type: string): Category {
  if (["access_changed", "member_joined", "project_assigned"].includes(type)) return "access";
  if (type.startsWith("client_request")) return "requests";
  if (type.startsWith("task_")) return "tasks";
  if (type.startsWith("bug_")) return "bugs";
  if (type === "comment" || type === "mention") return "discussion";
  if (type.startsWith("meeting_")) return "meetings";
  if (type.startsWith("action_item_")) return "actions";
  if (type === "sprint") return "sprints";
  return "other";
}

export const priorityOf = (n: Pick<Notification, "priority">): NotificationPriority => n.priority ?? "normal";
/** Worth interrupting someone for. */
export const needsAttention = (n: Pick<Notification, "priority">) => ["critical", "important"].includes(priorityOf(n));
export const PRIORITY_TAG: Partial<Record<NotificationPriority, { label: string; tone: "danger" | "warning" }>> = {
  critical: { label: "Critical", tone: "danger" }, important: { label: "Important", tone: "warning" },
};
