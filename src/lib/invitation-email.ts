/** The invitation message. Pure, so its escaping can be tested. */
const escape = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function invitationEmail({ workspace, inviter, role, url, expires }: { workspace: string; inviter: string; role: string; url: string; expires: string }) {
  const subject = `${inviter} invited you to ${workspace} on ProjectPulse`.replace(/[\r\n]+/g, " ").slice(0, 150);
  const text = [
    `${inviter} invited you to join "${workspace}" on ProjectPulse as ${role}.`, "",
    `Accept the invitation: ${url}`, "",
    `The link works once and expires on ${expires}. Sign in or create an account with this email address.`,
    "If you were not expecting this, you can ignore the message.",
  ].join("\n");
  const html = `<div style="font-family:system-ui,sans-serif;font-size:14px;color:#202428;line-height:1.6">
<p><strong>${escape(inviter)}</strong> invited you to join <strong>${escape(workspace)}</strong> on ProjectPulse as ${escape(role)}.</p>
<p><a href="${escape(url)}" style="display:inline-block;background:#16865b;color:#fff;padding:9px 16px;border-radius:6px;text-decoration:none">Accept invitation</a></p>
<p style="color:#5f6874">The link works once and expires on ${escape(expires)}. Sign in or create an account with this email address.<br>If you were not expecting this, you can ignore the message.</p>
</div>`;
  return { subject, text, html };
}
