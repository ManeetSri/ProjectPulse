/** Sample content for previews and render checks. Every link points at a placeholder host: nothing here is live. */
import * as t from "../src/lib/email/templates";
import type { RenderedEmail } from "../src/lib/email/layout";

const APP = "https://your-app.vercel.app";
const WS = `${APP}/w/sample`;
const base = { recipientName: "Priya Raman", workspace: "Northwind Product", appUrl: APP, settingsUrl: `${WS}/settings?tab=notifications` };
const long = {
  recipientName: "Bartholomew Alexander Featherstonehaugh-Worthington III",
  workspace: "The International Consortium for Extremely Long Workspace Names and Their Subsidiaries",
  project: "Next-generation omnichannel storefront replatforming with checkout, loyalty and returns",
};

export function samples(): { name: string; title: string; mail: RenderedEmail }[] {
  const app: [string, string, RenderedEmail][] = [
    ["invitation", "Workspace invitation", t.workspaceInvitation({ recipientName: null, workspace: base.workspace, inviter: "Olivia Owner", role: "Developer", projects: ["Mobile Banking Revamp", "Internal Tools Portal"], url: `${APP}/invite/SAMPLE-TOKEN-NOT-REAL`, expires: "10 Dec 2026" })],
    ["invitation-long", "Invitation with very long names", t.workspaceInvitation({ recipientName: long.recipientName, workspace: long.workspace, inviter: long.recipientName, role: "Project Manager", projects: [long.project], url: `${APP}/invite/SAMPLE-TOKEN-NOT-REAL`, expires: "10 Dec 2026" })],
    ["invitation-accepted", "Invitation accepted", t.invitationAccepted({ ...base, headline: "Sam Developer joined the workspace", detail: "Role: Developer", url: `${WS}/team` })],
    ["welcome", "Account welcome", t.accountWelcome(base)],
    ["project-assignment", "Project assignment", t.projectAssignment({ ...base, project: "Mobile Banking Revamp", projectKey: "MOB", url: `${WS}/projects/sample` })],
    ["task-assignment", "Task assignment", t.taskAssignment({ ...base, itemKey: "MOB-5", itemTitle: "Integrate payment gateway sandbox", project: "Mobile Banking Revamp", priority: "Critical", due: "5 Dec 2026", url: `${WS}/tasks/sample` })],
    ["task-assignment-minimal", "Task assignment, optional values missing", t.taskAssignment({ ...base, recipientName: null, itemTitle: "Tidy the release notes", url: `${WS}/tasks/sample` })],
    ["task-update", "Task status update", t.taskStatusUpdate({ ...base, headline: "MOB-5 is now In Review", itemKey: "MOB-5", itemTitle: "Integrate payment gateway sandbox", project: "Mobile Banking Revamp", status: "In Review", url: `${WS}/tasks/sample` })],
    ["bug-reported", "Bug reported", t.bugReported({ ...base, headline: "New critical bug: SHOP-BUG-1", itemKey: "SHOP-BUG-1", itemTitle: "Checkout total ignores discount codes", project: "Client A Storefront", severity: "Critical", url: `${WS}/bugs/sample` })],
    ["bug-assignment", "Bug assignment", t.bugAssignment({ ...base, itemKey: "MOB-BUG-2", itemTitle: "Payment button stays disabled after fixing a validation error", project: "Mobile Banking Revamp", severity: "Major", priority: "High", url: `${WS}/bugs/sample` })],
    ["bug-resolved", "Bug resolution", t.bugResolved({ ...base, headline: "MOB-BUG-3 is now Verified", itemKey: "MOB-BUG-3", itemTitle: "Transaction history shows duplicate rows", project: "Mobile Banking Revamp", status: "Verified", severity: "Major", url: `${WS}/bugs/sample` })],
    ["meeting-invitation", "Meeting invitation", t.meetingInvitation({ ...base, change: "invited", agenda: "Demo the payment flow.\nAgree what moves to the next sprint.", zoom: true, location: "https://zoom.us/j/0000000000-sample", meeting: "Sprint 2 review", when: "8 Dec 2026, 16:30 (Asia/Kolkata)", duration: "45 minutes", project: "Mobile Banking Revamp", organiser: "Priya Manager", url: `${WS}/meetings/sample` })],
    ["meeting-updated", "Meeting update", t.meetingInvitation({ ...base, change: "updated", meeting: "Sprint 2 review", when: "9 Dec 2026, 11:00 (Asia/Kolkata)", duration: "45 minutes", project: "Mobile Banking Revamp", organiser: "Priya Manager", url: `${WS}/meetings/sample` })],
    ["meeting-cancelled", "Meeting cancellation", t.meetingInvitation({ ...base, change: "cancelled", meeting: "Sprint 2 review", when: "8 Dec 2026, 16:30 (Asia/Kolkata)", url: `${WS}/meetings/sample` })],
    ["meeting-reminder", "Meeting reminder", t.meetingReminder({ ...base, meeting: "Daily standup", when: "4 Dec 2026, 09:30 (Asia/Kolkata)", duration: "15 minutes", project: "Mobile Banking Revamp", url: `${WS}/meetings/sample` })],
    ["member-removed", "Member removed", t.workspaceMemberRemoved({ ...base, appUrl: APP })],
  ];
  const filled = (html: string) => html
    .replace(/\{\{ if \.Data\.full_name \}\} \{\{ \.Data\.full_name \}\}\{\{ end \}\}/g, " Priya Raman")
    .replace(/\{\{ \.Email \}\}/g, "priya@your-company.test").replace(/\{\{ \.NewEmail \}\}/g, "priya.raman@your-company.test")
    .replace(/\{\{ \.OldEmail \}\}/g, "priya@old-company.test")
    .replace(/\{\{ \.ConfirmationURL \}\}/g, "https://your-project.supabase.co/auth/v1/verify?token=SAMPLE-NOT-REAL&type=signup&redirect_to=https://your-app.vercel.app/auth/callback")
    .replace(/\{\{ \.SiteURL \}\}/g, APP);
  const auth = t.supabaseTemplates().map((a): [string, string, RenderedEmail] => [`auth-${a.file}`, `Supabase: ${a.dashboard}`, { subject: a.mail.subject, html: filled(a.mail.html), text: filled(a.mail.text) }]);
  return [...app, ...auth].map(([name, title, mail]) => ({ name, title, mail }));
}
