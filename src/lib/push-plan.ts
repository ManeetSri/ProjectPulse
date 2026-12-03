/** Which push messages to send, and which device registrations are dead. Pure. */
export type Claimed = { id: string; user_id: string; workspace_id: string; type: string; title: string; body: string; link: string };
export type PushMessage = { token: string; data: { id: string; title: string; body: string; link: string }; webpush: { headers: Record<string, string> } };

const GONE = ["messaging/registration-token-not-registered", "messaging/invalid-registration-token"];

export function planPush(
  claimed: Claimed[], tokens: { user_id: string; token: string }[],
  muted: { user_id: string; type: string }[], memberships: { user_id: string; workspace_id: string }[],
): PushMessage[] {
  // Someone removed since the notification was written receives nothing about that workspace.
  const member = new Set(memberships.map((m) => `${m.user_id}:${m.workspace_id}`));
  const off = new Set(muted.map((p) => `${p.user_id}:${p.type}`));
  return claimed
    .filter((n) => member.has(`${n.user_id}:${n.workspace_id}`) && !off.has(`${n.user_id}:${n.type}`) && n.link.startsWith(`/w/${n.workspace_id}/`))
    .flatMap((n) => tokens.filter((t) => t.user_id === n.user_id)
      .map((t) => toMessage(t.token, { id: n.id, title: n.title, body: n.body, link: n.link })));
}

// Data-only messages: the service worker draws the notification, so it is never shown twice.
export const toMessage = (token: string, data: PushMessage["data"]): PushMessage => ({ token, data, webpush: { headers: { TTL: "86400" } } });

export const deadTokens = (batch: PushMessage[], responses: { error?: { code: string } }[]) =>
  responses.flatMap((r, i) => (r.error && GONE.includes(r.error.code) ? [batch[i].token] : []));
