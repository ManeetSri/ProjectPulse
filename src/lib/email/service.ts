import "server-only";
import { appBaseUrl } from "../app-url";
import { readEmailConfig } from "./config";
import { deliveryRecord } from "./diagnostics";
import type { Calendar } from "./ics";
import { withLogo, type RenderedEmail } from "./layout";
import { sendWithSmtp, type SendResult } from "./smtp";
import { workspaceInvitation } from "./templates";

/** The application's single way to send email. Business code never talks to the provider directly. */
export const emailConfig = () => readEmailConfig(process.env);

export async function deliver(kind: string, key: string, to: string, mail: RenderedEmail, toName?: string, extra?: { calendar?: Calendar; maxAttempts?: number }): Promise<SendResult> {
  const result = await sendWithSmtp(emailConfig(), to, withLogo(mail, appBaseUrl(process.env)), { key, toName, ...extra });
  // One structured line per message: type and recipient domain, never the address, subject, links or tokens.
  console.info(JSON.stringify(deliveryRecord(kind, key, to, result)));
  return result;
}

export const sendWorkspaceInvitation = (invitationId: string, to: string, content: Parameters<typeof workspaceInvitation>[0]) =>
  deliver("invitation", `invitation/${invitationId}`, to, workspaceInvitation(content));
