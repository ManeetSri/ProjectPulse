import "server-only";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";
import { deadTokens, planPush, type PushMessage } from "./push-plan";
import { createAdminClient } from "./supabase/admin";

const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
// Hosting dashboards store the key on one line with literal \n, and some keep the surrounding quotes.
const privateKey = process.env.FIREBASE_PRIVATE_KEY?.trim().replace(/^"|"$/g, "").replace(/\\n/g, "\n");

/** Firebase can send. */
export const firebaseReady = () => Boolean(projectId && clientEmail && privateKey);
/** Queued notifications can be delivered, which also needs the secret key to read them. */
export const pushServerConfigured = () => firebaseReady() && Boolean(process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY);

const app = () => getApps()[0] ?? initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) });

export async function sendMessages(messages: PushMessage[]) {
  let sent = 0, failed = 0;
  const dead: string[] = [];
  for (let i = 0; i < messages.length; i += 500) {
    const batch = messages.slice(i, i + 500);
    const result = await getMessaging(app()).sendEach(batch);
    sent += result.successCount;
    failed += result.failureCount;
    dead.push(...deadTokens(batch, result.responses));
    const codes = [...new Set(result.responses.flatMap((r) => (r.error ? [r.error.code] : [])))];
    if (codes.length) console.warn(JSON.stringify({ event: "push.send_errors", codes, count: result.failureCount }));
  }
  return { sent, failed, dead };
}

export async function dispatchPush() {
  const db = createAdminClient();
  if (!db) return;
  // Claim rows first so concurrent calls do not send the same notification twice.
  const since = new Date(Date.now() - 15 * 60_000).toISOString();
  const { data: claimed, error } = await db.from("notifications").update({ push_sent_at: new Date().toISOString() })
    .is("push_sent_at", null).gte("created_at", since).select("id, user_id, workspace_id, type, title, body, link");
  if (error) throw error;
  if (!claimed?.length) return;
  try {
    const users = [...new Set(claimed.map((n) => n.user_id))];
    const [tokens, prefs, memberships] = await Promise.all([
      db.from("push_tokens").select("user_id, token").in("user_id", users),
      db.from("notification_preferences").select("user_id, type").in("user_id", users).eq("push", false),
      db.from("workspace_members").select("user_id, workspace_id").in("user_id", users).is("deactivated_at", null),
    ]);
    const failed = tokens.error ?? prefs.error ?? memberships.error;
    if (failed) throw failed;
    const { dead } = await sendMessages(planPush(claimed, tokens.data ?? [], prefs.data ?? [], memberships.data ?? []));
    if (dead.length) await db.from("push_tokens").delete().in("token", dead);
  } catch (e) {
    // Nothing is known to have gone out: release the rows so the next call can try again.
    await db.from("notifications").update({ push_sent_at: null }).in("id", claimed.map((n) => n.id));
    throw e;
  }
}
