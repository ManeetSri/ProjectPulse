type Env = Record<string, string | undefined>;

const full = (value: string | undefined) => {
  const v = value?.trim().replace(/\/+$/, "") ?? "";
  return !v ? "" : /^https?:\/\//i.test(v) ? v : `https://${v}`;
};

/**
 * The public address used in emails. Configured values win over anything taken from a request,
 * so a forged Host header cannot redirect the person who receives a link. Netlify provides URL;
 * Vercel's system variables carry no scheme. Previews link to themselves unless APP_BASE_URL says otherwise.
 */
export function appBaseUrl(env: Env, requestOrigin?: string) {
  // A localhost value copied from a developer's settings is ignored on a deployment: nobody could open it.
  const set = (value: string | undefined) => { const url = full(value); return isHosted(env) && isLocalAddress(url) ? "" : url; };
  return set(env.APP_BASE_URL)
    || (env.VERCEL_ENV === "preview" ? full(env.VERCEL_BRANCH_URL || env.VERCEL_URL) : "")
    || set(env.NEXT_PUBLIC_SITE_URL)
    || (isNetlify(env) ? full(env.URL) : "")
    || full(env.VERCEL_PROJECT_PRODUCTION_URL)
    || set(requestOrigin);
}

export const isHosted = (env: Env) => Boolean(env.VERCEL) || isNetlify(env);

export const isNetlify = (env: Env) => Boolean(env.NETLIFY || env.SITE_ID);

export const isLocalAddress = (url: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(url);
