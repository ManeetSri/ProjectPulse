/**
 * Supabase's "Send Email" hook: Supabase Auth creates the tokens and asks this application to
 * deliver them. Verification follows the Standard Webhooks specification. Pure.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import type { RenderedEmail } from "./layout";
import * as t from "./templates";

const TOLERANCE_SECONDS = 300;

/** `secret` is the value Supabase shows, "v1,whsec_…". */
export function verifyHook(secret: string, headers: { id: string | null; timestamp: string | null; signature: string | null }, body: string, now = Date.now()) {
  const key = Buffer.from(secret.trim().replace(/^v1,/, "").replace(/^whsec_/, ""), "base64");
  const { id, timestamp, signature } = headers;
  if (key.length < 16 || !id || !timestamp || !signature) return false;
  if (!/^\d+$/.test(timestamp) || Math.abs(now / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return false;
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();
  return signature.split(" ").some((part) => {
    const [version, value] = part.split(",");
    if (version !== "v1" || !value) return false;
    const given = Buffer.from(value, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

export type HookPayload = {
  user?: { email?: string; new_email?: string; user_metadata?: { full_name?: string } };
  email_data?: { email_action_type?: string; token?: string; token_hash?: string; token_new?: string; token_hash_new?: string; redirect_to?: string; site_url?: string; old_email?: string };
};

export type AuthMessage = { to: string; mail: RenderedEmail };

/** The messages one hook call asks for. An empty list means the app has no flow that uses it. */
export function authMessages(payload: HookPayload, supabaseUrl: string, appUrl: string): AuthMessage[] {
  const user = payload.user ?? {}, data = payload.email_data ?? {};
  const type = data.email_action_type ?? "";
  const email = user.email ?? "";
  if (!email) return [];
  const greeting = t.hello(user.user_metadata?.full_name);
  const back = data.redirect_to || data.site_url || appUrl;
  const verify = (hash: string) => `${supabaseUrl.replace(/\/+$/, "")}/auth/v1/verify?token=${encodeURIComponent(hash)}&type=${encodeURIComponent(type)}&redirect_to=${encodeURIComponent(back)}`;
  const app = appUrl.replace(/\/+$/, "");
  const linked = (to: string, build: (url: string) => RenderedEmail, hash = data.token_hash): AuthMessage[] => (hash ? [{ to, mail: build(verify(hash)) }] : []);

  switch (type) {
    case "signup": return linked(email, (url) => t.signUpConfirmation({ greeting, email, url }));
    case "recovery": return linked(email, (url) => t.passwordReset({ greeting, email, url }));
    case "magiclink": case "invite": case "email": return linked(email, (url) => t.signInLink({ greeting, email, url }));
    case "email_change": {
      const next = user.new_email || email;
      const build = (url: string) => t.emailChangeConfirmation({ greeting, current: email, next, url });
      // Supabase's field names are reversed here: the current address is confirmed with
      // token_hash_new, and the new address with token_hash. With one field only, one message goes to the new address.
      return data.token_hash_new ? [...linked(email, build, data.token_hash_new), ...linked(next, build)] : linked(next, build);
    }
    case "reauthentication": return data.token ? [{ to: email, mail: t.verificationCode({ greeting, code: data.token }) }] : [];
    case "password_changed_notification": return [{ to: email, mail: t.passwordChanged({ greeting, email, url: `${app}/forgot-password` }) }];
    case "email_changed_notification": {
      const previous = data.old_email || email;
      return [{ to: previous, mail: t.emailAddressChanged({ greeting, previous, next: email, url: app }) }];
    }
    default: return [];
  }
}
