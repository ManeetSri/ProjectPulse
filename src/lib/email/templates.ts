/**
 * Every email ProjectPulse writes. The first group is sent by the application through Brevo.
 * The second group is rendered into Supabase's template variables (supabase/templates) because
 * Supabase Auth owns those flows and their tokens. Pure.
 */
import { renderEmail, type Detail, type RenderedEmail, type Tone } from "./layout";

const hello = (name?: string | null) => (name?.trim() ? `Hi ${name.trim()},` : "Hi there,");

export type Recipient = { recipientName?: string | null };
/** Links shown under notification emails. */
export type NoticeLinks = { appUrl: string; settingsUrl: string };
type InWorkspace = Recipient & NoticeLinks & { workspace: string; url: string };

const noticeFooter = (c: InWorkspace) => ({
  reason: `You received this because you belong to ${c.workspace} and email is switched on for this kind of event.`,
  footerLinks: [{ label: "Notification settings", url: c.settingsUrl }, { label: "Open ProjectPulse", url: c.appUrl }],
});

const SEVERITY: Record<string, Tone> = { critical: "danger", major: "warning", minor: "info", trivial: "neutral" };
const PRIORITY: Record<string, Tone> = { critical: "danger", high: "warning", medium: "info", low: "neutral" };
const toneOf = (table: Record<string, Tone>, value?: string | null): Tone => table[value?.toLowerCase() ?? ""] ?? "neutral";

export function workspaceInvitation(c: Recipient & { workspace: string; inviter: string; role: string; url: string; expires: string; projects?: string[] }): RenderedEmail {
  return renderEmail({
    subject: `${c.inviter} invited you to ${c.workspace} on ProjectPulse`,
    preheader: `Join ${c.workspace} as ${c.role}. The invitation expires on ${c.expires}.`,
    eyebrow: "Workspace invitation",
    title: `Join ${c.workspace}`,
    greeting: hello(c.recipientName),
    paragraphs: [[{ strong: c.inviter }, " invited you to work with them in ", { strong: c.workspace }, " on ProjectPulse."]],
    details: [
      { label: "Workspace", value: c.workspace },
      { label: "Your role", value: c.role, tone: "accent" },
      { label: "Projects", value: c.projects?.join(", ") },
      { label: "Invited by", value: c.inviter },
      { label: "Expires", value: c.expires },
    ],
    cta: { label: "Accept invitation", url: c.url },
    note: "The link works once. Sign in, or create an account, with the email address this message was sent to. Nothing in the workspace is visible to you until you accept.",
    reason: "If you were not expecting this invitation you can ignore it; no account is created for you.",
  });
}

export function invitationAccepted(c: InWorkspace & { headline: string; detail?: string | null }): RenderedEmail {
  return renderEmail({
    subject: `${c.headline}: ${c.workspace}`,
    preheader: `${c.headline}.`,
    eyebrow: "New member",
    title: c.headline,
    greeting: hello(c.recipientName),
    paragraphs: [["An invitation to ", { strong: c.workspace }, " was accepted. The new member now has the access their role allows."]],
    details: [{ label: "Workspace", value: c.workspace }, { label: "Joined as", value: c.detail?.replace(/^Role:\s*/i, ""), tone: "accent" }],
    cta: { label: "View members", url: c.url },
    ...noticeFooter(c),
  });
}

export function accountWelcome(c: Recipient & NoticeLinks): RenderedEmail {
  return renderEmail({
    subject: "Welcome to ProjectPulse",
    preheader: "Your email address is confirmed and your account is ready.",
    eyebrow: "Welcome",
    title: "Your account is ready",
    greeting: hello(c.recipientName),
    paragraphs: [
      ["Your email address is confirmed. ProjectPulse keeps projects, sprints, tasks, bugs and meetings in one place."],
      ["If a colleague invited you, open their invitation link to join their workspace. Otherwise you can create your own."],
    ],
    cta: { label: "Open ProjectPulse", url: c.appUrl },
    reason: "You received this because an account was created with this email address.",
  });
}

export function projectAssignment(c: InWorkspace & { project: string; projectKey?: string | null }): RenderedEmail {
  return renderEmail({
    subject: `You were added to ${c.project}`,
    preheader: `You now have access to ${c.project} in ${c.workspace}.`,
    eyebrow: "Project assignment",
    title: `You are on ${c.project}`,
    greeting: hello(c.recipientName),
    paragraphs: [["You were added to the project ", { strong: c.project }, ". Its work is now available to you."]],
    details: [{ label: "Project", value: c.project }, { label: "Key", value: c.projectKey }, { label: "Workspace", value: c.workspace }],
    cta: { label: "Open project", url: c.url },
    ...noticeFooter(c),
  });
}

type WorkItem = InWorkspace & { itemKey?: string | null; itemTitle: string; project?: string | null };
const item = (c: WorkItem): Detail[] => [{ label: "ID", value: c.itemKey }, { label: "Title", value: c.itemTitle }, { label: "Project", value: c.project }];
const named = (c: WorkItem) => c.itemKey || c.itemTitle;

export function taskAssignment(c: WorkItem & { priority?: string | null; due?: string | null }): RenderedEmail {
  return renderEmail({
    subject: `Assigned to you: ${named(c)} ${c.itemKey ? c.itemTitle : ""}`,
    preheader: c.itemTitle,
    eyebrow: "Task assigned",
    title: c.itemTitle,
    greeting: hello(c.recipientName),
    paragraphs: [["A task in ", { strong: c.workspace }, " is now assigned to you."]],
    details: [...item(c), { label: "Priority", value: c.priority, tone: toneOf(PRIORITY, c.priority) }, { label: "Due", value: c.due }],
    cta: { label: "Open task", url: c.url },
    ...noticeFooter(c),
  });
}

export function taskStatusUpdate(c: WorkItem & { headline: string; status?: string | null; due?: string | null }): RenderedEmail {
  return renderEmail({
    subject: `${c.headline}: ${c.itemTitle}`,
    preheader: c.itemTitle,
    eyebrow: "Task update",
    tone: "info",
    title: c.headline,
    greeting: hello(c.recipientName),
    paragraphs: [["A task you are involved in changed."]],
    details: [...item(c), { label: "Status", value: c.status, tone: "info" }, { label: "Due", value: c.due }],
    cta: { label: "Open task", url: c.url },
    ...noticeFooter(c),
  });
}

export function bugReported(c: WorkItem & { severity?: string | null; headline: string }): RenderedEmail {
  return renderEmail({
    subject: `${c.headline}: ${c.itemTitle}`,
    preheader: c.itemTitle,
    eyebrow: "New report",
    tone: toneOf(SEVERITY, c.severity) === "danger" ? "danger" : "warning",
    title: c.itemTitle,
    greeting: hello(c.recipientName),
    paragraphs: [["A new report is waiting for triage in ", { strong: c.workspace }, "."]],
    details: [...item(c), { label: "Severity", value: c.severity, tone: toneOf(SEVERITY, c.severity) }],
    cta: { label: "Review report", url: c.url },
    ...noticeFooter(c),
  });
}

export function bugAssignment(c: WorkItem & { severity?: string | null; priority?: string | null }): RenderedEmail {
  return renderEmail({
    subject: `Bug assigned to you: ${named(c)} ${c.itemKey ? c.itemTitle : ""}`,
    preheader: c.itemTitle,
    eyebrow: "Bug assigned",
    tone: "warning",
    title: c.itemTitle,
    greeting: hello(c.recipientName),
    paragraphs: [["A bug in ", { strong: c.workspace }, " is now assigned to you."]],
    details: [...item(c), { label: "Severity", value: c.severity, tone: toneOf(SEVERITY, c.severity) }, { label: "Priority", value: c.priority, tone: toneOf(PRIORITY, c.priority) }],
    cta: { label: "Open bug", url: c.url },
    ...noticeFooter(c),
  });
}

export function bugResolved(c: WorkItem & { headline: string; status?: string | null; severity?: string | null }): RenderedEmail {
  return renderEmail({
    subject: `${c.headline}: ${c.itemTitle}`,
    preheader: c.itemTitle,
    eyebrow: "Bug progress",
    title: c.headline,
    greeting: hello(c.recipientName),
    paragraphs: [["A bug you reported or follow has moved towards resolution."]],
    details: [...item(c), { label: "Status", value: c.status, tone: "accent" }, { label: "Severity", value: c.severity, tone: toneOf(SEVERITY, c.severity) }],
    cta: { label: "View bug", url: c.url },
    ...noticeFooter(c),
  });
}

type Meeting = InWorkspace & { meeting: string; when?: string | null; duration?: string | null; project?: string | null; organiser?: string | null };
const meetingDetails = (c: Meeting): Detail[] => [{ label: "Meeting", value: c.meeting }, { label: "When", value: c.when }, { label: "Length", value: c.duration }, { label: "Project", value: c.project }, { label: "Organiser", value: c.organiser }];

export function meetingInvitation(c: Meeting & { headline: string; cancelled?: boolean }): RenderedEmail {
  return renderEmail({
    subject: c.headline,
    preheader: [c.meeting, c.when].filter(Boolean).join(" · "),
    eyebrow: c.cancelled ? "Meeting cancelled" : "Meeting",
    tone: c.cancelled ? "danger" : "info",
    title: c.headline,
    greeting: hello(c.recipientName),
    paragraphs: [[c.cancelled ? "This meeting will not take place. No action is needed." : "Please check the details and let the organiser know whether you can attend."]],
    details: meetingDetails(c),
    cta: { label: c.cancelled ? "View meeting" : "View and respond", url: c.url },
    note: "Times are shown in the time zone set in your profile.",
    ...noticeFooter(c),
  });
}

export function meetingReminder(c: Meeting): RenderedEmail {
  return renderEmail({
    subject: `Reminder: ${c.meeting}`,
    preheader: c.when ? `Starts ${c.when}.` : "Starts within 24 hours.",
    eyebrow: "Reminder",
    tone: "info",
    title: `${c.meeting} is coming up`,
    greeting: hello(c.recipientName),
    paragraphs: [["This meeting starts within the next 24 hours."]],
    details: meetingDetails(c),
    cta: { label: "Open meeting", url: c.url },
    note: "Times are shown in the time zone set in your profile.",
    ...noticeFooter(c),
  });
}

export function workspaceMemberRemoved(c: Recipient & { workspace: string; appUrl: string }): RenderedEmail {
  return renderEmail({
    subject: `Your access to ${c.workspace} has ended`,
    preheader: `You are no longer a member of ${c.workspace}.`,
    eyebrow: "Access change",
    tone: "warning",
    title: `You were removed from ${c.workspace}`,
    greeting: hello(c.recipientName),
    paragraphs: [
      ["You are no longer a member of ", { strong: c.workspace }, ", so you can no longer open its projects or files."],
      ["Your account and your other workspaces are not affected. If you think this is a mistake, contact a workspace administrator."],
    ],
    cta: { label: "Open ProjectPulse", url: c.appUrl },
    reason: "You received this because your workspace access changed.",
  });
}

/* ---------------------------------------------------------------- Supabase Auth templates */

const SUPABASE_NAME = "Hi{{ if .Data.full_name }} {{ .Data.full_name }}{{ end }},";
const LINK_NOTE = "The link works once and expires after a short time. Open it in the same browser you started from.";

export type AuthTemplate = { file: string; dashboard: string; mail: RenderedEmail };

export function supabaseTemplates(): AuthTemplate[] {
  return [
    { file: "confirmation", dashboard: "Confirm sign up", mail: renderEmail({
      subject: "Confirm your ProjectPulse email address",
      preheader: "One click confirms your address and activates your account.",
      eyebrow: "Email verification",
      title: "Confirm your email address",
      greeting: SUPABASE_NAME,
      paragraphs: [["Confirm that ", { strong: "{{ .Email }}" }, " is yours to finish creating your ProjectPulse account."]],
      cta: { label: "Confirm email address", url: "{{ .ConfirmationURL }}" },
      note: LINK_NOTE,
      reason: "If you did not create an account, ignore this message and nothing happens.",
    }) },
    { file: "recovery", dashboard: "Reset password", mail: renderEmail({
      subject: "Reset your ProjectPulse password",
      preheader: "Choose a new password for your account.",
      eyebrow: "Password reset",
      title: "Choose a new password",
      greeting: SUPABASE_NAME,
      paragraphs: [["We received a request to reset the password for ", { strong: "{{ .Email }}" }, "."]],
      cta: { label: "Reset password", url: "{{ .ConfirmationURL }}" },
      note: LINK_NOTE,
      reason: "If you did not ask for this, ignore this message. Your password stays as it is.",
    }) },
    { file: "email_change", dashboard: "Change email address", mail: renderEmail({
      subject: "Confirm your new ProjectPulse email address",
      preheader: "Confirm the change of your sign-in address.",
      eyebrow: "Email change",
      tone: "info",
      title: "Confirm the change of email address",
      greeting: SUPABASE_NAME,
      paragraphs: [["A change of your ProjectPulse sign-in address was requested. It takes effect only after it is confirmed."]],
      details: [{ label: "Current address", value: "{{ .Email }}" }, { label: "New address", value: "{{ .NewEmail }}" }],
      cta: { label: "Confirm change", url: "{{ .ConfirmationURL }}" },
      note: `${LINK_NOTE} You may be asked to confirm from both addresses.`,
      reason: "If you did not request this change, do not click the button, and change your password.",
    }) },
    { file: "password_changed", dashboard: "Security: Password changed", mail: renderEmail({
      subject: "Your ProjectPulse password was changed",
      preheader: "If this was you, no action is needed.",
      eyebrow: "Security notice",
      tone: "warning",
      title: "Your password was changed",
      greeting: SUPABASE_NAME,
      paragraphs: [["The password for ", { strong: "{{ .Email }}" }, " was just changed. If you made this change, no action is needed."]],
      cta: { label: "This was not me: reset password", url: "{{ .SiteURL }}/forgot-password" },
      reason: "Security notices are sent for every change and cannot be switched off from your profile.",
    }) },
    { file: "email_changed", dashboard: "Security: Email address changed", mail: renderEmail({
      subject: "Your ProjectPulse email address was changed",
      preheader: "Your sign-in address is different now.",
      eyebrow: "Security notice",
      tone: "warning",
      title: "Your sign-in address was changed",
      greeting: SUPABASE_NAME,
      paragraphs: [["The email address on your ProjectPulse account changed. If you made this change, no action is needed."]],
      details: [{ label: "Previous address", value: "{{ .OldEmail }}" }, { label: "New address", value: "{{ .Email }}" }],
      cta: { label: "Open ProjectPulse", url: "{{ .SiteURL }}" },
      reason: "If you did not make this change, contact your workspace administrator immediately.",
    }) },
  ];
}
