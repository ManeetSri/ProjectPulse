/** OAuth 2.0 for the one central account. Server only. */
import { SCOPES, type GoogleConfig } from "./config";
import { classify, GoogleError } from "./errors";

export type Tokens = { access: string; refresh?: string; expiresAt: Date; scope: string; email?: string };

export function consentUrl(config: GoogleConfig, state: string) {
  const url = new URL(config.authUrl);
  url.search = new URLSearchParams({
    client_id: config.clientId, redirect_uri: config.redirectUri, response_type: "code", scope: SCOPES.join(" "),
    // A refresh token is only issued for offline access with fresh consent.
    access_type: "offline", prompt: "consent", include_granted_scopes: "false", state,
  }).toString();
  return url.toString();
}

/** The address in the identity token. It arrived directly from Google over TLS, in answer to our secret. */
function emailOf(idToken: string | undefined) {
  try { return (JSON.parse(Buffer.from(idToken!.split(".")[1], "base64url").toString()) as { email?: string }).email; } catch { return undefined; }
}

async function token(config: GoogleConfig, fields: Record<string, string>): Promise<Tokens> {
  let response: Response;
  try {
    response = await fetch(config.tokenUrl, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({ client_id: config.clientId, client_secret: config.clientSecret, ...fields }),
    });
  } catch {
    throw new GoogleError("retry", "Google could not be reached. It will be tried again.");
  }
  const body = (await response.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; id_token?: string; error?: string };
  if (!response.ok || !body.access_token) {
    // invalid_grant: revoked, expired or replaced. Only a person can fix that.
    if (body.error === "invalid_grant") throw new GoogleError("blocked", "Google no longer accepts the connection. Reconnect the account.", response.status, body.error);
    if (body.error === "invalid_client" || body.error === "unauthorized_client") throw new GoogleError("blocked", "The Google client ID or secret is not accepted.", response.status, body.error);
    throw classify(response.status || 500, body.error ?? "");
  }
  return { access: body.access_token, refresh: body.refresh_token, expiresAt: new Date(Date.now() + (body.expires_in ?? 3600) * 1000), scope: body.scope ?? "", email: emailOf(body.id_token) };
}

export const exchangeCode = (config: GoogleConfig, code: string) => token(config, { grant_type: "authorization_code", code, redirect_uri: config.redirectUri });
export const refreshAccess = (config: GoogleConfig, refresh: string) => token(config, { grant_type: "refresh_token", refresh_token: refresh });

export async function revoke(config: GoogleConfig, refresh: string) {
  try {
    await fetch(config.revokeUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: refresh }), signal: AbortSignal.timeout(8_000) });
    return true;
  } catch { return false; }
}
