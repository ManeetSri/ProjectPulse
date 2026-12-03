/**
 * Demo dataset. Every record is identifiable (workspaces have is_demo = true and a "[Demo]"
 * prefix, users end in @demo.projectpulse.test) and removable with `npm run seed:remove`.
 */
export const DEMO_EMAIL_DOMAIN = "@demo.projectpulse.test";

/** Local default only. Override with DEMO_PASSWORD before seeding a shared deployment. */
export const DEFAULT_DEMO_PASSWORD = "PulseDemo!2026";

export const DEMO_USERS = [
  { key: "owner", name: "Olivia Owner (Demo)", job: "Workspace owner" },
  { key: "admin", name: "Arun Admin (Demo)", job: "Operations admin" },
  { key: "pm", name: "Priya Manager (Demo)", job: "Project manager" },
  { key: "dev", name: "Dev Developer (Demo)", job: "Senior developer" },
  { key: "dev2", name: "Sam Developer (Demo)", job: "Mobile developer" },
  { key: "qa", name: "Quinn Tester (Demo)", job: "QA engineer" },
  { key: "client", name: "Casey Client (Demo)", job: "Product owner, Client A" },
  { key: "freelancer", name: "Farah Freelancer (Demo)", job: "Contractor" },
] as const;

export type DemoUserKey = (typeof DEMO_USERS)[number]["key"];
export const demoEmail = (key: DemoUserKey) => `${key}${DEMO_EMAIL_DOMAIN}`;

type Row = Record<string, unknown>;
export type DemoTable = { table: string; rows: Row[] };

const id = (group: number, n: number) =>
  `de300000-000${group.toString(16)}-4000-8000-${n.toString(16).padStart(12, "0")}`;

export function buildDemo(u: Record<DemoUserKey, string>, now = new Date()): DemoTable[] {
  const day = (offset: number) => new Date(now.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
  const at = (offset: number, hour = 10, minute = 0) => {
    const d = new Date(now.getTime() + offset * 86_400_000);
    d.setUTCHours(hour, minute, 0, 0);
    return d.toISOString();
  };

  const W1 = id(1, 1), W2 = id(1, 2);
  const MOB = id(2, 1), TOOL = id(2, 2), SHOP = id(2, 3);
  const S1 = id(3, 1), S2 = id(3, 2), S3 = id(3, 3);
  const wsOf: Record<string, string> = { [MOB]: W1, [TOOL]: W1, [SHOP]: W2 };

  const workspaces: Row[] = [
    { id: W1, name: "[Demo] Internal Development", description: "Sample data. Safe to delete.", owner_id: u.owner, is_demo: true },
    { id: W2, name: "[Demo] Client A", description: "Sample client engagement. Safe to delete.", owner_id: u.owner, is_demo: true },
  ];

  const member = (workspace_id: string, key: DemoUserKey, role: string) => ({ workspace_id, user_id: u[key], role });
  const members = [
    member(W1, "owner", "owner"), member(W1, "admin", "admin"), member(W1, "pm", "project_manager"), member(W1, "dev", "developer"),
    member(W1, "dev2", "developer"), member(W1, "qa", "qa"), member(W1, "freelancer", "developer"),
    member(W2, "owner", "owner"), member(W2, "admin", "admin"), member(W2, "pm", "project_manager"), member(W2, "dev", "developer"),
    member(W2, "qa", "qa"), member(W2, "client", "client"), member(W2, "freelancer", "qa"),
  ];

  const projects: Row[] = [
    { id: MOB, workspace_id: W1, key: "MOB", name: "Mobile Banking Revamp", description: "Rebuild of onboarding and payments in the mobile app.", client_name: "Internal", start_date: day(-40), deadline: day(45), status: "active", created_by: u.owner },
    { id: TOOL, workspace_id: W1, key: "TOOL", name: "Internal Tools Portal", description: "Self-service portal for the operations team.", client_name: "Internal", start_date: day(-10), deadline: day(80), status: "planning", created_by: u.owner },
    { id: SHOP, workspace_id: W2, key: "SHOP", name: "Client A Storefront", description: "Web storefront with checkout and order tracking.", client_name: "Client A", client_contact: "product@client-a.test", start_date: day(-25), deadline: day(30), status: "active", created_by: u.owner },
  ];

  const team: [string, DemoUserKey[]][] = [
    [MOB, ["pm", "dev", "dev2", "qa"]],
    [TOOL, ["pm", "dev", "freelancer"]],
    [SHOP, ["pm", "dev", "qa", "client", "freelancer"]],
  ];
  const projectMembers = team.flatMap(([project_id, keys]) =>
    keys.map((k) => ({ project_id, workspace_id: wsOf[project_id], user_id: u[k] })));

  const completedTask = (n: number, key: string, title: string, hours: number, doneOffset: number) =>
    ({ id: id(4, n), key, title, estimate_hours: hours, status: "done", completed_at: at(doneOffset, 15) });
  const s1Tasks = [
    completedTask(1, "MOB-1", "Design the new onboarding flow", 12, -24),
    completedTask(2, "MOB-2", "Build phone number verification", 16, -20),
    completedTask(3, "MOB-3", "Set up crash reporting", 6, -17),
  ];

  const sprints: Row[] = [
    { id: S1, workspace_id: W1, project_id: MOB, name: "Sprint 1: Onboarding", goal: "New users can verify and sign up.", start_date: day(-30), end_date: day(-16), status: "completed", activated_at: at(-30), completed_at: at(-16, 17), created_by: u.pm,
      report: { committed_tasks: 3, completed_tasks: 3, committed_hours: 34, completed_hours: 34, unestimated_tasks: 0, carried_tasks: 0, carried_to: null, tasks: s1Tasks } },
    { id: S2, workspace_id: W1, project_id: MOB, name: "Sprint 2: Payments", goal: "Users can send a payment end to end.", start_date: day(-8), end_date: day(6), status: "active", activated_at: at(-8), created_by: u.pm },
    { id: S3, workspace_id: W2, project_id: SHOP, name: "Sprint 1: Checkout", goal: "Guest checkout works on web.", start_date: day(-6), end_date: day(8), status: "active", activated_at: at(-6), created_by: u.pm },
  ];

  const M1 = id(11, 1), M2 = id(11, 2);
  const milestones: Row[] = [
    { id: M1, workspace_id: W1, project_id: MOB, name: "Payments launch", description: "Everything needed to take the first live payment.", due_date: day(20), status: "open", client_visible: false, created_by: u.pm },
    { id: M2, workspace_id: W2, project_id: SHOP, name: "Checkout go-live", description: "Guest checkout in production.", due_date: day(14), status: "open", client_visible: true, created_by: u.pm },
  ];

  let t = 0;
  const task = (project_id: string, sprint_id: string | null, title: string, status: string, priority: string,
    assignee: DemoUserKey | null, due: number | null, estimate: number | null, extra: Row = {}) => {
    t += 1;
    return {
      id: id(4, t), workspace_id: wsOf[project_id], project_id, sprint_id, title, status, priority,
      description: `${title}. Sample task created by the demo seed.`,
      assignee_id: assignee ? u[assignee] : null, reporter_id: u.pm, due_date: due === null ? null : day(due),
      estimate_hours: estimate, actual_hours: null, labels: [], client_visible: false, position: t,
      completed_at: null, created_at: at(-32 + t, 9), ...extra,
    };
  };
  const tasks = [
    task(MOB, S1, "Design the new onboarding flow", "done", "high", "dev", -22, 12, { completed_at: at(-24, 15), actual_hours: 14, labels: ["design"], created_at: at(-31) }),
    task(MOB, S1, "Build phone number verification", "done", "critical", "dev2", -18, 16, { completed_at: at(-20, 15), actual_hours: 18, labels: ["auth"], created_at: at(-31) }),
    task(MOB, S1, "Set up crash reporting", "done", "medium", "dev", -16, 6, { completed_at: at(-17, 15), actual_hours: 5, created_at: at(-31) }),
    task(MOB, S2, "Payment form with validation", "done", "high", "dev", -2, 10, { type: "story", story_points: 5, milestone_id: M1, completed_at: at(-3, 14), actual_hours: 9, labels: ["payments"], created_at: at(-9) }),
    task(MOB, S2, "Integrate payment gateway sandbox", "in_progress", "critical", "dev2", 2, 20, { type: "story", story_points: 8, milestone_id: M1, actual_hours: 8, labels: ["payments"], created_at: at(-9) }),
    task(MOB, S2, "Transaction history screen", "qa_testing", "medium", "dev", -1, 8, { type: "story", story_points: 3, milestone_id: M1, actual_hours: 9, created_at: at(-9) }),
    task(MOB, S2, "Receipt sharing", "todo", "low", "dev2", 5, 4, { story_points: 2, milestone_id: M1, created_at: at(-9) }),
    task(MOB, null, "Biometric login", "backlog", "medium", null, null, 14, { type: "epic" }),
    task(TOOL, null, "Define access request workflow", "in_progress", "high", "freelancer", 4, 6),
    task(TOOL, null, "Wireframes for the portal home", "todo", "medium", "dev", -3, 5),
    task(TOOL, null, "Audit log export", "backlog", "low", null, null, null),
    task(SHOP, S3, "Guest checkout page", "in_review", "high", "dev", 1, 16, { type: "story", story_points: 8, milestone_id: M2, client_visible: true, created_at: at(-7) }),
    task(SHOP, S3, "Order confirmation email", "todo", "medium", "dev", 6, 6, { story_points: 3, milestone_id: M2, client_visible: true, created_at: at(-7) }),
    task(SHOP, S3, "Address autocomplete", "done", "medium", "dev", -1, 5, { story_points: 3, milestone_id: M2, client_visible: true, completed_at: at(-2, 16), actual_hours: 6, created_at: at(-7) }),
    task(SHOP, null, "Refactor cart state management", "backlog", "low", null, null, 8, { type: "chore" }),
    task(MOB, S2, "Retry failed gateway webhooks", "todo", "high", "dev2", 3, 4, { parent_id: id(4, 5), story_points: 2, created_at: at(-6, 9) }),
    task(MOB, S2, "Map sandbox error codes", "done", "medium", "dev2", 1, 2, { parent_id: id(4, 5), story_points: 1, completed_at: at(-2, 12), created_at: at(-6, 9) }),
  ];

  const taskComments = [
    { id: id(5, 1), task_id: id(4, 5), author_id: u.dev2, body: "Sandbox credentials work; webhooks still failing on retries.", created_at: at(-2, 11) },
    { id: id(5, 2), task_id: id(4, 6), author_id: u.qa, body: "Pagination looks wrong past 50 rows, checking.", created_at: at(-1, 12) },
  ];

  let b = 0;
  const bug = (project_id: string, title: string, status: string, severity: string, priority: string,
    reporter: DemoUserKey, assignee: DemoUserKey | null, createdOffset: number, extra: Row = {}) => {
    b += 1;
    const resolved = ["fixed", "ready_for_qa", "verified", "closed"].includes(status) ? at(createdOffset + 2, 13) : null;
    const closed = ["closed", "rejected", "duplicate"].includes(status) ? at(createdOffset + 3, 16) : null;
    return {
      id: id(6, b), workspace_id: wsOf[project_id], project_id, title, status, severity, priority, kind: "bug",
      description: `${title}. Sample bug created by the demo seed.`,
      steps: "1. Open the app\n2. Follow the flow in the title\n3. Observe the result",
      expected_result: "The flow completes without errors.", actual_result: "The problem in the title occurs.",
      environment: "web", app_version: "2.4.0", reporter_id: u[reporter], assignee_id: assignee ? u[assignee] : null,
      client_visible: reporter === "client", resolved_at: resolved, closed_at: closed, reopen_count: status === "reopened" ? 1 : 0,
      created_at: at(createdOffset, 9), ...extra,
    };
  };
  const bugs = [
    bug(MOB, "App crashes when the OTP field is pasted into", "closed", "critical", "high", "qa", "dev2", -26, { environment: "ios" }),
    bug(MOB, "Payment button stays disabled after fixing a validation error", "in_progress", "major", "high", "qa", "dev", -4, { environment: "android", related_task_id: id(4, 4) }),
    bug(MOB, "Transaction history shows duplicate rows", "ready_for_qa", "major", "medium", "qa", "dev", -5, { related_task_id: id(4, 6) }),
    bug(MOB, "Gateway timeout is reported as success", "assigned", "critical", "high", "pm", "dev2", -1, { environment: "staging" }),
    bug(MOB, "Currency symbol misaligned in dark mode", "triaged", "trivial", "low", "dev", null, -3, { environment: "ios" }),
    bug(TOOL, "Request form loses input on refresh", "reported", "minor", "medium", "freelancer", null, -2),
    bug(SHOP, "Checkout total ignores discount codes", "reopened", "critical", "high", "client", "dev", -9, { environment: "production" }),
    bug(SHOP, "Product images load slowly on mobile", "verified", "minor", "medium", "client", "dev", -12),
    bug(SHOP, "Please allow saving multiple delivery addresses", "reported", "minor", "medium", "client", null, -1, { kind: "feedback" }),
    bug(SHOP, "Cart badge count is off by one", "fixed", "minor", "low", "freelancer", "dev", -6, { environment: "web" }),
  ];

  const bugComments = [
    { id: id(7, 1), bug_id: id(6, 7), author_id: u.qa, body: "Still reproducible with stacked codes. Reopening.", is_internal: true, created_at: at(-3, 10) },
    { id: id(7, 2), bug_id: id(6, 7), author_id: u.pm, body: "We reproduced this and a second fix is on the way.", is_internal: false, created_at: at(-3, 11) },
    { id: id(7, 3), bug_id: id(6, 8), author_id: u.dev, body: "Switched to responsive image sizes.", kind: "resolution", is_internal: false, created_at: at(-10, 13) },
    { id: id(7, 4), bug_id: id(6, 3), author_id: u.dev, body: "Root cause: cursor reused across pages.", kind: "resolution", is_internal: true, created_at: at(-1, 9) },
  ];

  const meeting = (n: number, workspace_id: string, project_id: string, title: string, meeting_type: string,
    offset: number, hour: number, minutes: number, status: string, organizer: DemoUserKey) => ({
    id: id(8, n), workspace_id, project_id, title, meeting_type, status, organizer_id: u[organizer],
    description: "Sample meeting created by the demo seed.", agenda: "1. Progress\n2. Blockers\n3. Next steps",
    starts_at: at(offset, hour), ends_at: at(offset, hour, minutes), timezone: "Asia/Kolkata",
    meeting_url: "https://meet.google.com/demo-link-xyz",
  });
  const meetings = [
    meeting(1, W1, MOB, "Sprint 1 retrospective", "retrospective", -15, 10, 45, "completed", "pm"),
    meeting(2, W1, MOB, "Daily standup", "daily_standup", 1, 4, 15, "scheduled", "pm"),
    meeting(3, W1, MOB, "Sprint 2 review", "sprint_review", 6, 9, 45, "scheduled", "pm"),
    meeting(4, W2, SHOP, "Client A weekly sync", "client_discussion", -4, 11, 30, "completed", "pm"),
    meeting(5, W2, SHOP, "Checkout demo with Client A", "client_discussion", 3, 11, 45, "scheduled", "pm"),
  ];
  const attendees: [number, DemoUserKey[]][] = [
    [1, ["pm", "dev", "dev2", "qa"]], [2, ["pm", "dev", "dev2", "qa"]], [3, ["owner", "pm", "dev", "dev2", "qa"]],
    [4, ["pm", "client", "dev"]], [5, ["pm", "client", "dev", "qa"]],
  ];
  const participants = attendees.flatMap(([n, keys]) => keys.map((k) => ({
    meeting_id: id(8, n), workspace_id: meetings[n - 1].workspace_id, user_id: u[k],
    response: k === "pm" ? "accepted" : "pending",
  })));
  const notes = [
    { id: id(9, 1), meeting_id: id(8, 1), kind: "minutes", body: "Estimates were close. QA needs builds earlier in the sprint.", author_id: u.pm },
    { id: id(9, 2), meeting_id: id(8, 1), kind: "decision", body: "Feature freeze two days before sprint end.", author_id: u.pm },
    { id: id(9, 3), meeting_id: id(8, 4), kind: "minutes", body: "Reviewed checkout progress and the discount code defect.", author_id: u.pm, shared_with_client: true },
    { id: id(9, 4), meeting_id: id(8, 4), kind: "minutes", body: "Internal: budget for extra QA time to be discussed.", author_id: u.pm, shared_with_client: false },
    { id: id(9, 5), meeting_id: id(8, 4), kind: "decision", body: "Guest checkout ships before saved addresses.", author_id: u.pm, shared_with_client: true },
  ];
  const actions = [
    { id: id(10, 1), meeting_id: id(8, 1), title: "Automate nightly QA builds", assignee_id: u.dev2, due_date: day(-5), status: "open", created_by: u.pm },
    { id: id(10, 2), meeting_id: id(8, 1), title: "Update the definition of done", assignee_id: u.pm, due_date: day(-12), status: "done", completed_at: at(-13), created_by: u.pm },
    { id: id(10, 3), meeting_id: id(8, 4), title: "Share discount code test cases", assignee_id: u.client, due_date: day(2), status: "open", shared_with_client: true, created_by: u.pm },
    { id: id(10, 4), meeting_id: id(8, 4), title: "Fix discount stacking", assignee_id: u.dev, due_date: day(1), status: "open", created_by: u.pm },
  ];

  return [
    { table: "workspaces", rows: workspaces },
    { table: "workspace_members", rows: members },
    { table: "projects", rows: projects },
    { table: "project_members", rows: projectMembers },
    { table: "sprints", rows: sprints },
    { table: "milestones", rows: milestones },
    { table: "tasks", rows: tasks },
    { table: "task_comments", rows: taskComments },
    { table: "bugs", rows: bugs },
    { table: "bug_comments", rows: bugComments },
    { table: "meetings", rows: meetings },
    { table: "meeting_participants", rows: participants },
    { table: "meeting_notes", rows: notes },
    { table: "action_items", rows: actions },
  ];
}
