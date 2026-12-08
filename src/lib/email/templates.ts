/**
 * Every email ProjectPulse writes. The first group is about work in the application. The second
 * covers sign-in flows that Supabase Auth owns: Supabase creates the tokens, and the messages are
 * rendered either by the send-email hook (auth.ts) or into dashboard templates. Pure.
 */
import { renderEmail, withLogo, type Detail, type RenderedEmail, type Segment, type Tone } from "./layout";

export const hello = (name?: string | null) => (name?.trim() ? `Hi ${name.trim()},` : "Hi,");

export type Recipient = { recipientName?: string | null };
/** Links shown under notification emails. */
export type NoticeLinks = { appUrl: string; settingsUrl: string };
type InWorkspace = Recipient & NoticeLinks & { workspace: string; url: string };

const noticeFooter = (c: InWorkspace) => ({
  reason: `You're getting this because you're a member of ${c.workspace} and this kind of email is switched on.`,
  footerLinks: [{ label: "Notification settings", url: c.settingsUrl }, { label: "Open ProjectPulse", url: c.appUrl }],
});

// Keyed by the words shown, since that is what a message is given.
const SEVERITY: Record<string, Tone> = { "blocks work": "danger", serious: "warning", small: "info", cosmetic: "neutral" };
const PRIORITY: Record<string, Tone> = { urgent: "danger", high: "warning", medium: "info", low: "neutral" };
const toneOf = (table: Record<string, Tone>, value?: string | null): Tone => table[value?.toLowerCase() ?? ""] ?? "neutral";

export function workspaceInvitation(c: Recipient & { workspace: string; inviter: string; role: string; url: string; expires: string; projects?: string[] }): RenderedEmail {
  return renderEmail({
    subject: `${c.inviter} invited you to ${c.workspace} on ProjectPulse`,
    eyebrow: "Invitation",
    title: `Join ${c.workspace}`,
    greeting: hello(c.recipientName),
    paragraphs: [[{ strong: c.inviter }, " invited you to work with them in ", { strong: c.workspace }, " on ProjectPulse."]],
    details: [
      { label: "Your role", value: c.role, tone: "accent" },
      { label: "Projects", value: c.projects?.join(", ") },
      { label: "Valid until", value: c.expires },
    ],
    cta: { label: "Accept invitation", url: c.url },
    note: "Sign in or create an account with this email address. The link works once.",
    reason: `You're getting this because ${c.inviter} entered your address to invite you. Not expecting it? Ignore it: nothing happens unless you accept.`,
  });
}

export function invitationAccepted(c: InWorkspace & { headline: string; detail?: string | null }): RenderedEmail {
  return renderEmail({
    subject: c.headline,
    eyebrow: "Members",
    title: c.headline,
    greeting: hello(c.recipientName),
    paragraphs: [[{ strong: c.workspace }, " has a new member. It's worth checking they are on the right projects."]],
    details: [{ label: "Joined as", value: c.detail?.replace(/^Role:\s*/i, ""), tone: "accent" }],
    cta: { label: "See members", url: c.url },
    ...noticeFooter(c),
  });
}

export function accountWelcome(c: Recipient & NoticeLinks): RenderedEmail {
  return renderEmail({
    subject: "Your ProjectPulse account is ready",
    eyebrow: "Account",
    title: "You're all set",
    greeting: hello(c.recipientName),
    paragraphs: [
      ["Your email address is confirmed."],
      ["If someone invited you, open their invitation link to join their workspace."],
    ],
    cta: { label: "Open ProjectPulse", url: c.appUrl },
    reason: "You're getting this because an account was created with this email address.",
  });
}

export function projectAssignment(c: InWorkspace & { project: string; projectKey?: string | null }): RenderedEmail {
  return renderEmail({
    subject: `You were added to the project ${c.project}`,
    eyebrow: "Project",
    title: `You're on the ${c.project} team`,
    greeting: hello(c.recipientName),
    paragraphs: [["You've been added to the project ", { strong: c.project }, " in ", { strong: c.workspace }, "."]],
    details: [{ label: "Key", value: c.projectKey }],
    cta: { label: "Open project", url: c.url },
    ...noticeFooter(c),
  });
}

type WorkItem = InWorkspace & { itemKey?: string | null; itemTitle: string; project?: string | null };
const item = (c: WorkItem): Detail[] => [{ label: "ID", value: c.itemKey }, { label: "Title", value: c.itemTitle }, { label: "Project", value: c.project }];
const named = (c: WorkItem) => [c.itemKey, c.itemTitle].filter(Boolean).join(" ");

export function taskAssignment(c: WorkItem & { priority?: string | null; due?: string | null }): RenderedEmail {
  return renderEmail({
    subject: `Assigned to you: ${named(c)}`,
    eyebrow: "Task",
    title: c.itemTitle,
    greeting: hello(c.recipientName),
    paragraphs: [["This task in ", { strong: c.workspace }, " is now yours."]],
    details: [...item(c), { label: "Priority", value: c.priority, tone: toneOf(PRIORITY, c.priority) }, { label: "Due", value: c.due }],
    cta: { label: "Open task", url: c.url },
    ...noticeFooter(c),
  });
}

export function taskStatusUpdate(c: WorkItem & { headline: string; status?: string | null; due?: string | null }): RenderedEmail {
  return renderEmail({
    subject: c.headline,
    eyebrow: "Task",
    tone: "info",
    title: c.headline,
    greeting: hello(c.recipientName),
    paragraphs: [[{ strong: c.itemTitle }, " has changed. Here is where it stands."]],
    details: [...item(c), { label: "Status", value: c.status, tone: "info" }, { label: "Due", value: c.due }],
    cta: { label: "Open task", url: c.url },
    ...noticeFooter(c),
  });
}

export function bugReported(c: WorkItem & { severity?: string | null; headline: string }): RenderedEmail {
  return renderEmail({
    subject: c.headline,
    eyebrow: "Bug",
    tone: toneOf(SEVERITY, c.severity) === "danger" ? "danger" : "warning",
    title: c.itemTitle,
    greeting: hello(c.recipientName),
    paragraphs: [["Someone reported this in ", { strong: c.project || c.workspace }, ". It needs a first look."]],
    details: [...item(c), { label: "How bad", value: c.severity, tone: toneOf(SEVERITY, c.severity) }],
    cta: { label: "Open report", url: c.url },
    ...noticeFooter(c),
  });
}

export function bugAssignment(c: WorkItem & { severity?: string | null; priority?: string | null }): RenderedEmail {
  return renderEmail({
    subject: `Bug assigned to you: ${named(c)}`,
    eyebrow: "Bug",
    tone: "warning",
    title: c.itemTitle,
    greeting: hello(c.recipientName),
    paragraphs: [["This bug in ", { strong: c.workspace }, " is now yours."]],
    details: [...item(c), { label: "How bad", value: c.severity, tone: toneOf(SEVERITY, c.severity) }, { label: "Priority", value: c.priority, tone: toneOf(PRIORITY, c.priority) }],
    cta: { label: "Open bug", url: c.url },
    ...noticeFooter(c),
  });
}

export function bugResolved(c: WorkItem & { headline: string; status?: string | null; severity?: string | null }): RenderedEmail {
  return renderEmail({
    subject: c.headline,
    eyebrow: "Bug",
    title: c.headline,
    greeting: hello(c.recipientName),
    paragraphs: [[{ strong: c.itemTitle }, " is now ", c.status ?? "updated", "."]],
    details: [...item(c), { label: "Status", value: c.status, tone: "accent" }, { label: "How bad", value: c.severity, tone: toneOf(SEVERITY, c.severity) }],
    cta: { label: "Open bug", url: c.url },
    ...noticeFooter(c),
  });
}

/** A comment, review or question passed between the team and a client. */
export const collaboration = (c: WorkItem & { headline: string; message?: string | null; question?: boolean; reply?: boolean; finished?: boolean }) => renderEmail({
  subject: c.headline,
  eyebrow: c.question ? "Question" : c.finished ? "Finished work" : c.reply ? "Reply" : "Client feedback",
  tone: c.question ? "warning" : "info",
  title: c.headline,
  greeting: hello(c.recipientName),
  paragraphs: [[c.question ? "The team needs a little more from you about " : c.finished ? "Work shared with you is finished: " : "There is something new on ", { strong: c.itemTitle }, "."], ...(c.message?.trim() ? [[c.message.trim()]] : [])],
  details: item(c),
  cta: { label: c.question ? "Answer in ProjectPulse" : c.finished ? "Review it in ProjectPulse" : "Open in ProjectPulse", url: c.url },
  ...noticeFooter(c),
});

type ClientRequestMail = WorkItem & { headline: string; message?: string | null; kind: string; status: string };
const requestMail = (c: ClientRequestMail, opening: Segment[]) => renderEmail({
  subject: c.headline,
  eyebrow: "Request",
  tone: "info",
  title: c.itemTitle,
  greeting: hello(c.recipientName),
  paragraphs: [opening, ...(c.message?.trim() ? [[c.message.trim()]] : [])],
  details: [{ label: "Project", value: c.project }, { label: "About", value: c.kind }, { label: "Status", value: c.status, tone: "info" }],
  cta: { label: "Open request", url: c.url },
  ...noticeFooter(c),
});
/** To the people who answer requests. */
export const clientRequestReceived = (c: ClientRequestMail) => requestMail(c, ["There's something from a client on ", { strong: c.project || c.workspace }, "."]);
/** To the client who asked. */
export const clientRequestUpdate = (c: ClientRequestMail) => requestMail(c, ["There's an update on your request."]);

type Meeting = InWorkspace & { meeting: string; when?: string | null; duration?: string | null; project?: string | null; organiser?: string | null; attendees?: string[]; location?: string | null; description?: string | null; agenda?: string | null };
const SHOWN = 12;
const attendeeList = (names?: string[]) => (names?.length ? `${names.slice(0, SHOWN).join(", ")}${names.length > SHOWN ? ` and ${names.length - SHOWN} more` : ""}` : null);
const meetingDetails = (c: Meeting): Detail[] => [{ label: "Meeting", value: c.meeting }, { label: "When", value: c.when }, { label: "Length", value: c.duration }, { label: "Project", value: c.project }, { label: "Organiser", value: c.organiser }, { label: "Participants", value: attendeeList(c.attendees) }, { label: "Location or link", value: c.location }];
/** The description and agenda as paragraphs, shortened so the message stays small. */
const meetingText = (c: Meeting) => ([["About", c.description], ["Agenda", c.agenda]] as const)
  .filter(([, value]) => value?.trim())
  .map(([label, value]) => [{ strong: `${label}: ` }, value!.trim().length > 1500 ? `${value!.trim().slice(0, 1500)}…` : value!.trim()]);

export type MeetingMessage = "invited" | "updated" | "cancelled" | "removed";
const MEETING_COPY: Record<MeetingMessage, { prefix: string; eyebrow: string; tone: Tone; text: string }> = {
  invited: { prefix: "Invitation", eyebrow: "Meeting", tone: "info", text: "You're invited. The attached file adds this to your calendar, and you can reply in ProjectPulse." },
  updated: { prefix: "Updated", eyebrow: "Meeting updated", tone: "warning", text: "Something changed. The attached file updates the entry in your calendar." },
  cancelled: { prefix: "Cancelled", eyebrow: "Meeting cancelled", tone: "danger", text: "This meeting is off. The attached file removes it from your calendar." },
  removed: { prefix: "Removed from", eyebrow: "Meeting", tone: "neutral", text: "You're no longer on the participant list. The attached file removes it from your calendar." },
};

const ZOOM_COPY: Record<MeetingMessage, string> = {
  invited: "You're invited to a Zoom meeting. The attached file adds it to your calendar.",
  updated: "Something changed. The attached file updates your calendar.",
  cancelled: "This meeting is off. The attached file removes it from your calendar.",
  removed: "You're no longer invited. The attached file removes it from your calendar.",
};

export function meetingInvitation(c: Meeting & { change: MeetingMessage; /** Invited by address, with no account. */ guest?: boolean; dates?: string[]; zoom?: boolean }): RenderedEmail {
  const copy = MEETING_COPY[c.change];
  const live = c.change === "invited" || c.change === "updated";
  return renderEmail({
    subject: `${copy.prefix}: ${c.meeting}${c.when ? ` (${c.when})` : ""}`,
    eyebrow: copy.eyebrow,
    tone: copy.tone,
    title: c.meeting,
    greeting: hello(c.recipientName),
    paragraphs: [[c.zoom ? ZOOM_COPY[c.change] : copy.text], ...(live ? meetingText(c) : []), ...(c.dates && c.dates.length > 1 ? [[{ strong: live ? "Dates: " : "Dates affected: " }, attendeeList(c.dates)!]] : [])],
    details: live ? meetingDetails(c) : meetingDetails({ ...c, location: null }),
    cta: c.guest ? (live && c.location ? { label: "Join with Zoom", url: c.location } : undefined) : { label: live ? "View and reply" : "Open ProjectPulse", url: c.url },
    note: c.guest ? "Times are shown in the meeting's time zone." : "Times are shown in the time zone set in your profile.",
    ...(c.guest ? { reason: `You're getting this because ${c.organiser ?? "someone"} added your address to this meeting in ProjectPulse.` } : noticeFooter(c)),
  });
}

export function meetingReminder(c: Meeting): RenderedEmail {
  return renderEmail({
    subject: `Coming up: ${c.meeting}`,
    eyebrow: "Reminder",
    tone: "info",
    title: c.meeting,
    greeting: hello(c.recipientName),
    paragraphs: [[c.when ? `This starts ${c.when}.` : "This starts within a day."]],
    details: meetingDetails(c),
    cta: { label: "Open meeting", url: c.url },
    note: "Times are shown in the time zone set in your profile.",
    ...noticeFooter(c),
  });
}

export function workspaceMemberRemoved(c: Recipient & { workspace: string; appUrl: string }): RenderedEmail {
  return renderEmail({
    subject: `You no longer have access to ${c.workspace}`,
    eyebrow: "Access",
    tone: "warning",
    title: `You were removed from ${c.workspace}`,
    greeting: hello(c.recipientName),
    paragraphs: [
      ["You are no longer a member of ", { strong: c.workspace }, ", so its projects and files are closed to you."],
      ["Your account and any other workspaces are unchanged. If this looks wrong, ask a workspace admin."],
    ],
    cta: { label: "Open ProjectPulse", url: c.appUrl },
    reason: "You're getting this because your access changed.",
  });
}

export const meetingRequest = (c: WorkItem & { headline: string; message?: string | null; preferred: string; status: string }) => renderEmail({
  subject: c.headline,
  eyebrow: "Meeting request",
  tone: "info",
  title: c.itemTitle,
  greeting: hello(c.recipientName),
  paragraphs: [[c.message?.trim() || "There's an update on a meeting request."]],
  details: [{ label: "Project", value: c.project }, { label: "Preferred time", value: c.preferred }, { label: "Status", value: c.status, tone: "info" }],
  cta: { label: "Open request", url: c.url },
  ...noticeFooter(c),
});

export const emailVerification = (c: Recipient & { email: string; url: string }) => renderEmail({
  subject: "Confirm your address for ProjectPulse notifications",
  eyebrow: "Account",
  title: "Is this your address?",
  greeting: hello(c.recipientName),
  paragraphs: [["Confirm that mail sent to ", { strong: c.email }, " reaches you, and ProjectPulse will send your notifications there."]],
  cta: { label: "Confirm address", url: c.url },
  note: "The link works once, for 24 hours.",
  reason: "You're getting this because someone signed in to ProjectPulse with this address asked to confirm it. Wasn't you? Ignore it: nothing changes.",
});

/** Sent only by `npm run email:send`, to an address typed by the person running it. */
export const deliveryTest = (c: { url: string; sentAt: string }) => renderEmail({
  subject: "ProjectPulse email delivery test",
  eyebrow: "Test",
  tone: "neutral",
  title: "This is a delivery test",
  greeting: "Hi,",
  paragraphs: [["This message checks that email from this ProjectPulse installation arrives and displays correctly."]],
  details: [{ label: "Sent at", value: c.sentAt }],
  cta: { label: "Open ProjectPulse", url: c.url },
  reason: "You're getting this because someone who manages this ProjectPulse installation entered your address to test it.",
});

/* ---------------------------------------------------------------- sign-in and security */

const LINK_NOTE = "The link works once and expires after a short time. Open it in the same browser you started from.";
type Greeting = { greeting: string };

export const signUpConfirmation = (c: Greeting & { email: string; url: string }) => renderEmail({
  subject: "Confirm your email address for ProjectPulse",
  eyebrow: "Account",
  title: "Confirm your email address",
  greeting: c.greeting,
  paragraphs: [["Confirm that ", { strong: c.email }, " is yours to finish creating your account."]],
  cta: { label: "Confirm email address", url: c.url },
  note: LINK_NOTE,
  reason: "You're getting this because this address was used to create a ProjectPulse account. If that was not you, ignore this message and nothing happens.",
});

export const passwordReset = (c: Greeting & { email: string; url: string }) => renderEmail({
  subject: "Reset your ProjectPulse password",
  eyebrow: "Password reset",
  title: "Choose a new password",
  greeting: c.greeting,
  paragraphs: [["Someone asked to reset the password for ", { strong: c.email }, "."]],
  cta: { label: "Reset password", url: c.url },
  note: LINK_NOTE,
  reason: "You're getting this because a password reset was requested for your ProjectPulse account. If you did not ask for it, ignore this message: your password stays as it is.",
});

export const emailChangeConfirmation = (c: Greeting & { current: string; next: string; url: string }) => renderEmail({
  subject: "Confirm your new ProjectPulse sign-in address",
  eyebrow: "Email change",
  tone: "info",
  title: "Confirm your new address",
  greeting: c.greeting,
  paragraphs: [["You asked to change your sign-in address. Nothing changes until it is confirmed."]],
  details: [{ label: "Current address", value: c.current }, { label: "New address", value: c.next }],
  cta: { label: "Confirm change", url: c.url },
  note: `${LINK_NOTE} You may be asked to confirm from both addresses.`,
  reason: "You're getting this because a change of sign-in address was requested for your ProjectPulse account. If you did not request it, do not click the button, and change your password.",
});

export const passwordChanged = (c: Greeting & { email: string; url: string }) => renderEmail({
  subject: "Your ProjectPulse password was changed",
  eyebrow: "Security notice",
  tone: "warning",
  title: "Your password was changed",
  greeting: c.greeting,
  paragraphs: [["The password for ", { strong: c.email }, " was just changed. If that was you, there is nothing to do."]],
  cta: { label: "This was not me: reset password", url: c.url },
  reason: "Security notices are sent for every change and cannot be switched off from your profile.",
});

export const emailAddressChanged = (c: Greeting & { previous: string; next: string; url: string }) => renderEmail({
  subject: "Your ProjectPulse sign-in address changed",
  eyebrow: "Security notice",
  tone: "warning",
  title: "Your sign-in address was changed",
  greeting: c.greeting,
  paragraphs: [["The email address on your account changed. If that was you, there is nothing to do."]],
  details: [{ label: "Previous address", value: c.previous }, { label: "New address", value: c.next }],
  cta: { label: "Open ProjectPulse", url: c.url },
  reason: "You're getting this because the sign-in address of your ProjectPulse account changed. If you did not make this change, contact your workspace administrator immediately.",
});

export const signInLink = (c: Greeting & { email: string; url: string }) => renderEmail({
  subject: "Your ProjectPulse sign-in link",
  eyebrow: "Sign in",
  title: "Continue to ProjectPulse",
  greeting: c.greeting,
  paragraphs: [["Use this link to continue as ", { strong: c.email }, "."]],
  cta: { label: "Continue", url: c.url },
  note: LINK_NOTE,
  reason: "You're getting this because a sign-in link was requested for this address. If you did not ask for it, ignore this message.",
});

export const verificationCode = (c: Greeting & { code: string }) => renderEmail({
  subject: "Your ProjectPulse verification code",
  eyebrow: "Verification",
  title: "Your code",
  greeting: c.greeting,
  paragraphs: [["Enter this code where you were asked for it."]],
  details: [{ label: "Code", value: c.code, tone: "accent" }],
  reason: "You're getting this because a verification code was requested for your ProjectPulse account. If you did not ask for it, change your password.",
});

export type AuthTemplate = { file: string; dashboard: string; mail: RenderedEmail };

/** The same messages with Supabase's template variables, for projects that paste them into the dashboard instead of using the hook. */
export function supabaseTemplates(): AuthTemplate[] {
  const greeting = "Hi{{ if .Data.full_name }} {{ .Data.full_name }}{{ end }},";
  const list: AuthTemplate[] = [
    { file: "confirmation", dashboard: "Confirm sign up", mail: signUpConfirmation({ greeting, email: "{{ .Email }}", url: "{{ .ConfirmationURL }}" }) },
    { file: "recovery", dashboard: "Reset password", mail: passwordReset({ greeting, email: "{{ .Email }}", url: "{{ .ConfirmationURL }}" }) },
    { file: "email_change", dashboard: "Change email address", mail: emailChangeConfirmation({ greeting, current: "{{ .Email }}", next: "{{ .NewEmail }}", url: "{{ .ConfirmationURL }}" }) },
    { file: "password_changed", dashboard: "Security: Password changed", mail: passwordChanged({ greeting, email: "{{ .Email }}", url: "{{ .SiteURL }}/forgot-password" }) },
    { file: "email_changed", dashboard: "Security: Email address changed", mail: emailAddressChanged({ greeting, previous: "{{ .OldEmail }}", next: "{{ .Email }}", url: "{{ .SiteURL }}" }) },
  ];
  return list.map((item) => ({ ...item, mail: withLogo(item.mail, "{{ .SiteURL }}") }));
}
