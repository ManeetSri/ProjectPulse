import "server-only";
import { sendWithBrevo, type SendResult } from "./brevo";
import { readEmailConfig } from "./config";
import type { RenderedEmail } from "./layout";
import { workspaceInvitation } from "./templates";

/** The application's single way to send email. Business code never talks to the provider directly. */
export const emailConfig = () => readEmailConfig(process.env);

export async function deliver(kind: string, key: string, to: string, mail: RenderedEmail, toName?: string): Promise<SendResult> {
  const result = await sendWithBrevo(emailConfig(), to, mail, { key, toName });
  // One structured line per attempt. Addresses, subjects, links and tokens stay out of the log.
  console.info(JSON.stringify({
    event: "email.send", provider: "brevo", kind, key, ok: result.ok, attempts: result.attempts,
    ...(result.ok ? { messageId: result.id } : { code: result.code, retryable: result.retryable }),
  }));
  return result;
}

export const sendWorkspaceInvitation = (invitationId: string, to: string, content: Parameters<typeof workspaceInvitation>[0]) =>
  deliver("invitation", `invitation/${invitationId}`, to, workspaceInvitation(content));
