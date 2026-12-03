import { Bell, Bug, CalendarDays, CheckSquare, ListChecks, MessageSquare, Timer, UserPlus, type LucideIcon } from "lucide-react";

export type Category = "tasks" | "bugs" | "discussion" | "meetings" | "actions" | "sprints" | "members" | "other";
export const CATEGORIES: Record<Category, { label: string; icon: LucideIcon }> = {
  tasks: { label: "Tasks", icon: CheckSquare }, bugs: { label: "Bugs", icon: Bug }, discussion: { label: "Comments & mentions", icon: MessageSquare },
  meetings: { label: "Meetings", icon: CalendarDays }, actions: { label: "Action items", icon: ListChecks }, sprints: { label: "Sprints", icon: Timer },
  members: { label: "Members", icon: UserPlus }, other: { label: "Other", icon: Bell },
};

export function categoryOf(type: string): Category {
  if (type.startsWith("task_")) return "tasks";
  if (type.startsWith("bug_")) return "bugs";
  if (type === "comment" || type === "mention") return "discussion";
  if (type.startsWith("meeting_")) return "meetings";
  if (type.startsWith("action_item_")) return "actions";
  if (type === "sprint") return "sprints";
  if (type === "member_joined") return "members";
  return "other";
}
