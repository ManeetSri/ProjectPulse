import "server-only";
import { appBaseUrl } from "../app-url";
import { readEmailConfig } from "./config";
import { sendWithGmail, type SendResult } from "./gmail";
import { withLogo, type RenderedEmail } from "./layout";
import type { Calendar } from "./mime";
import { workspaceInvitation } from "./templates";

/** The application's single way to send email. Business code never talks to the provider directly. */
export const emailConfig = () => readEmailConfig(process.env);

export async function deliver(kind: string, key: string, to: string, mail: RenderedEmail, toName?: string, extra?: { calendar?: Calendar; maxAttempts?: number }): Promise<SendResult> {
  const result = await sendWithGmail(emailConfig(), to, withLogo(mail, appBaseUrl(process.env)), { key, toName, ...extra });
  // One structured line per attempt. Addresses, subjects, links and tokens stay out of the log.
  console.info(JSON.stringify({
    event: "email.send", provider: "gmail", kind, key, ok: result.ok, attempts: result.attempts,
    ...(result.ok ? { messageId: result.id } : { code: result.code, retryable: result.retryable }),
  }));
  return result;
}

export const sendWorkspaceInvitation = (invitationId: string, to: string, content: Parameters<typeof workspaceInvitation>[0]) =>
  deliver("invitation", `invitation/${invitationId}`, to, workspaceInvitation(content));
