import "server-only";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import { createAdminClient } from "./supabase/admin";

const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");
const secret = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

export const pushServerConfigured = () => Boolean(projectId && clientEmail && privateKey && secret);

const GONE = ["messaging/registration-token-not-registered", "messaging/invalid-registration-token"];

export async function dispatchPush() {
  const db = createAdminClient();
  if (!db) return;
  const app = getApps()[0] ?? initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) });
  // Claim rows first so concurrent calls do not send the same notification twice.
  const since = new Date(Date.now() - 15 * 60_000).toISOString();
  const { data: claimed, error } = await db.from("notifications").update({ push_sent_at: new Date().toISOString() })
    .is("push_sent_at", null).gte("created_at", since).select("id, user_id, workspace_id, type, title, body, link");
  if (error) throw error;
  if (!claimed?.length) return;
  const users = [...new Set(claimed.map((n) => n.user_id))];
  const [tokens, prefs, memberships] = await Promise.all([
    db.from("push_tokens").select("user_id, token").in("user_id", users),
    db.from("notification_preferences").select("user_id, type").in("user_id", users).eq("push", false),
    db.from("workspace_members").select("user_id, workspace_id").in("user_id", users).is("deactivated_at", null),
  ]);
  // Someone removed since the notification was written receives nothing about that workspace.
  const member = new Set((memberships.data ?? []).map((m) => `${m.user_id}:${m.workspace_id}`));
  const muted = new Set((prefs.data ?? []).map((p) => `${p.user_id}:${p.type}`));
  const messages = claimed
    .filter((n) => member.has(`${n.user_id}:${n.workspace_id}`) && !muted.has(`${n.user_id}:${n.type}`))
    .flatMap((n) => (tokens.data ?? []).filter((t) => t.user_id === n.user_id)
      .map((t) => ({ token: t.token, data: { id: n.id, title: n.title, body: n.body, link: n.link } })));
  if (!messages.length) return;
  const stale: string[] = [];
  for (let i = 0; i < messages.length; i += 500) {
    const batch = messages.slice(i, i + 500);
    const result = await getMessaging(app).sendEach(batch);
    result.responses.forEach((r, j) => { if (r.error && GONE.includes(r.error.code)) stale.push(batch[j].token); });
  }
  if (stale.length) await db.from("push_tokens").delete().in("token", stale);
}
