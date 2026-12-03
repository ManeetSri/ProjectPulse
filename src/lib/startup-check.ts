import { appBaseUrl, isLocalAddress, isNetlify } from "./app-url";
import { readEmailConfig, type Env } from "./email/config";

const PUSH_SERVER = ["FIREBASE_CLIENT_EMAIL", "FIREBASE_PRIVATE_KEY"];
const PUSH_WEB = ["NEXT_PUBLIC_FIREBASE_API_KEY", "NEXT_PUBLIC_FIREBASE_PROJECT_ID", "NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID", "NEXT_PUBLIC_FIREBASE_APP_ID", "NEXT_PUBLIC_FIREBASE_VAPID_KEY"];

/** Configuration mistakes worth printing when the server starts. Names variables, never values. */
export function configurationProblems(env: Env) {
  const out: string[] = [];
  const email = readEmailConfig(env);
  out.push(...email.problems.map((p) => `email: ${p}`), ...email.warnings.map((p) => `email: ${p}`));
  const secret = env.SUPABASE_SECRET_KEY?.trim() || env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (email.ready && !secret) out.push("email: SUPABASE_SECRET_KEY is not set, so only invitations are emailed.");
  const base = appBaseUrl(env);
  const hosted = Boolean(env.VERCEL) || isNetlify(env);
  if (email.ready && !base) out.push("email: APP_BASE_URL is not set, so notification emails have no address to link to.");
  if (hosted && base && isLocalAddress(base)) out.push("APP_BASE_URL or NEXT_PUBLIC_SITE_URL points at localhost on a deployment.");
  const web = PUSH_WEB.filter((n) => !env[n]?.trim()), server = PUSH_SERVER.filter((n) => !env[n]?.trim());
  if (web.length && web.length < PUSH_WEB.length) out.push(`push: missing ${web.join(", ")}.`);
  if (!web.length && (server.length || !secret)) out.push(`push: devices can register but nothing can be sent; missing ${[...server, ...(secret ? [] : ["SUPABASE_SECRET_KEY"])].join(", ")}.`);
  if (hosted && !env.CRON_SECRET?.trim()) out.push("CRON_SECRET is not set, so the scheduled delivery run is refused.");
  return out;
}
