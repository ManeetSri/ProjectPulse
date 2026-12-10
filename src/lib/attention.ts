/**
 * What is waiting on the person looking at Home, most pressing first. Pure, so the rules can be
 * tested without a screen. Every row it is given has already passed the database's permissions.
 */
import { BUG_DONE } from "./constants";
import { addDays } from "./format";

export type Attention = {
  key: string;
  /** The one item by name, or how many there are. */
  text: string;
  /** What the button says when this is the next step. */
  action: string;
  href: string;
  urgent?: boolean;
};

type Named = { label: string; href: string };

/** One thing is named and opened directly; several are counted and listed. */
function entry(key: string, rows: Named[], one: (label: string) => string, many: (n: number) => string, action: string, listHref: string, urgent?: boolean): Attention[] {
  if (!rows.length) return [];
  const single = rows.length === 1;
  return [{ key, text: single ? one(rows[0].label) : many(rows.length), href: single ? rows[0].href : listHref, action, urgent }];
}

type TaskRow = { id: string; key: string; title: string; status: string; assignee_id: string | null; due_date: string | null; updated_at?: string };
type BugRow = { id: string; key: string; title: string; status: string; assignee_id: string | null; reporter_id: string | null; awaiting_reporter?: boolean };
type Review = { task_id: string; verdict: string; created_at: string };

export type TeamInput = {
  base: string; userId: string; today: string;
  focus: "manager" | "tester" | "developer";
  tasks: TaskRow[]; bugs: BugRow[];
  /** Meetings the viewer is part of that start today. */
  meetingsToday: { id: string; title: string }[];
  followUps: { meeting_id: string; title: string; due_date: string | null }[];
  /** The rest is for whoever runs the work; others pass nothing. */
  requests?: { id: string; title: string; status: string }[];
  meetingRequests?: { id: string; title: string }[];
  reviews?: Review[];
  unstaffed?: { name: string }[];
};

export function teamAttention({ base, userId, today, focus, tasks, bugs, meetingsToday, followUps, requests = [], meetingRequests = [], reviews = [], unstaffed = [] }: TeamInput): Attention[] {
  const task = (t: TaskRow): Named => ({ label: `${t.key} ${t.title}`, href: `${base}/tasks/${t.id}` });
  const bug = (b: BugRow): Named => ({ label: `${b.key} ${b.title}`, href: `${base}/bugs/${b.id}` });
  const open = tasks.filter((t) => t.status !== "done");
  const openBugs = bugs.filter((b) => !BUG_DONE.includes(b.status));
  const mine = open.filter((t) => t.assignee_id === userId);
  const late = (list: TaskRow[]) => list.filter((t) => t.due_date && t.due_date < today);

  const meetings = entry("meetings", meetingsToday.map((m) => ({ label: m.title, href: `${base}/meetings/${m.id}` })),
    (label) => `Meeting today: ${label}`, (n) => `${n} meetings today`, "Open", `${base}/meetings?view=today`);
  const promises = entry("follow-ups", followUps.map((a) => ({ label: a.title, href: `${base}/meetings/${a.meeting_id}` })),
    (label) => `Follow-up for you: ${label}`, (n) => `${n} follow-ups are yours to do`, "See them", `${base}/overview#follow-ups`,
    followUps.some((a) => !!a.due_date && a.due_date < today));
  const myLate = entry("overdue", late(mine).map(task), (label) => `${label} is overdue`, (n) => `${n} of your tasks are overdue`, "Open", `${base}/tasks?scope=overdue`, true);

  if (focus === "manager") {
    // The latest word on each task. Asked-for changes stay here until the work is picked up again.
    const latest = new Map<string, Review>();
    for (const r of [...reviews].sort((a, b) => a.created_at.localeCompare(b.created_at))) latest.set(r.task_id, r);
    const sentBack = tasks.filter((t) => t.status === "done" && latest.get(t.id)?.verdict === "changes_requested");
    return [
      ...entry("changes", sentBack.map(task), (label) => `A client asked for changes to ${label}`, (n) => `Clients asked for changes to ${n} tasks`, "Look", `${base}/tasks?scope=done`, true),
      ...entry("requests", requests.filter((r) => r.status === "pending").map((r) => ({ label: r.title, href: `${base}/requests/${r.id}` })),
        (label) => `A client request is waiting: ${label}`, (n) => `${n} client requests are waiting for an answer`, "Answer", `${base}/requests`, true),
      ...entry("overdue", late(open).map(task), (label) => `${label} is overdue`, (n) => `${n} tasks are overdue`, "Open", `${base}/tasks?scope=overdue`, true),
      ...entry("new-bugs", openBugs.filter((b) => b.status === "reported").map(bug), (label) => `New bug to look at: ${label}`, (n) => `${n} new bugs need a first look`, "Review", `${base}/bugs`),
      // Work still waiting to be planned is not expected to have a person yet.
      ...entry("unassigned", open.filter((t) => !t.assignee_id && t.status !== "backlog").map(task), (label) => `Nobody is on ${label}`, (n) => `${n} tasks have nobody on them`, "Assign", `${base}/tasks`),
      ...entry("meeting-requests", meetingRequests.map((r) => ({ label: r.title, href: `${base}/meeting-requests/${r.id}` })),
        (label) => `Someone asked for a meeting: ${label}`, (n) => `${n} meeting requests are waiting`, "Answer", `${base}/meetings?view=requests`),
      ...entry("unstaffed", unstaffed.map((m) => ({ label: m.name, href: `${base}/team` })),
        (label) => `${label} is not on any project yet`, (n) => `${n} people are not on any project yet`, "Add them", `${base}/team`),
      ...meetings, ...promises,
    ];
  }

  if (focus === "tester") {
    return [
      ...entry("reopened", openBugs.filter((b) => b.status === "reopened").map(bug), (label) => `Reopened: ${label}`, (n) => `${n} bugs were reopened`, "Open", `${base}/bugs`, true),
      ...entry("verify", openBugs.filter((b) => b.status === "ready_for_qa").map(bug), (label) => `Ready to check: ${label}`, (n) => `${n} fixes are ready to check`, "Check", `${base}/bugs?scope=verify`),
      ...entry("testing", open.filter((t) => t.status === "qa_testing").map(task), (label) => `Waiting for testing: ${label}`, (n) => `${n} tasks are waiting for testing`, "Test", `${base}/tasks`),
      ...myLate, ...meetings, ...promises,
    ];
  }

  const week = addDays(today, 7);
  const stale = addDays(today, -7);
  return [
    ...myLate,
    ...entry("fix", openBugs.filter((b) => b.assignee_id === userId && ["assigned", "in_progress", "reopened"].includes(b.status)).map(bug),
      (label) => `Bug for you to fix: ${label}`, (n) => `${n} bugs are yours to fix`, "Open", `${base}/bugs?scope=mine`),
    ...entry("soon", mine.filter((t) => t.due_date && t.due_date >= today && t.due_date <= week).map(task),
      (label) => `${label} is due this week`, (n) => `${n} of your tasks are due this week`, "Open", `${base}/tasks?scope=soon`),
    // Work marked as under way that nothing has happened to for a week.
    ...entry("stale", mine.filter((t) => t.status === "in_progress" && !!t.updated_at && t.updated_at.slice(0, 10) < stale).map(task),
      (label) => `${label} has had no update for a week`, (n) => `${n} of your tasks in progress have had no update for a week`, "Update", `${base}/tasks?scope=mine`),
    ...meetings, ...promises,
  ];
}

type SharedRow = { id: string; key: string; title: string; status: string; completed_at: string | null };

/** How long finished work keeps asking for a client's say. */
export const APPROVAL_DAYS = 30;

/** Shared work that was finished lately and that this client has not answered since. */
export function awaitingApproval<T extends SharedRow>(shared: T[], reviews: Review[], today: string): T[] {
  const since = addDays(today, -APPROVAL_DAYS);
  return shared.filter((t) => t.status === "done" && !!t.completed_at && t.completed_at.slice(0, 10) >= since
    && !reviews.some((r) => r.task_id === t.id && Date.parse(r.created_at) >= Date.parse(t.completed_at!)));
}

export type ClientInput = {
  base: string; userId: string;
  approvals: SharedRow[];
  bugs: BugRow[];
  /** Unread notices about replies and updates, newest first. */
  replies: { title: string; link: string }[];
  meetingsToday: { id: string; title: string }[];
};

export function clientAttention({ base, userId, approvals, bugs, replies, meetingsToday }: ClientInput): Attention[] {
  // Work already listed for approval is not repeated as news.
  const listed = new Set(approvals.map((t) => `${base}/shared/${t.id}`));
  const news = replies.filter((r) => !listed.has(r.link));
  return [
    ...entry("approve", approvals.map((t) => ({ label: t.title, href: `${base}/shared/${t.id}` })),
      (label) => `Finished and waiting for your OK: ${label}`, (n) => `${n} finished pieces of work are waiting for your OK`, "Review", `${base}/overview#approvals`, true),
    ...entry("questions", bugs.filter((b) => b.reporter_id === userId && b.awaiting_reporter && !BUG_DONE.includes(b.status)).map((b) => ({ label: b.title, href: `${base}/bugs/${b.id}` })),
      (label) => `The team has a question about "${label}"`, (n) => `The team has questions about ${n} problems you reported`, "Answer", `${base}/bugs`, true),
    ...entry("replies", news.map((r) => ({ label: r.title, href: r.link })), (label) => label, (n) => `${n} new replies and updates`, "Read", `${base}/notifications`),
    ...entry("meetings", meetingsToday.map((m) => ({ label: m.title, href: `${base}/meetings/${m.id}` })),
      (label) => `Meeting today: ${label}`, (n) => `${n} meetings today`, "Open", `${base}/meetings?view=today`),
  ];
}
