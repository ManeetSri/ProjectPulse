type Env = Record<string, string | undefined>;

const full = (value: string | undefined) => {
  const v = value?.trim().replace(/\/+$/, "") ?? "";
  return !v ? "" : /^https?:\/\//i.test(v) ? v : `https://${v}`;
};

/**
 * The public address used in emails. Configured values win over anything taken from a request,
 * so a forged Host header cannot redirect the person who receives a link. Vercel's system
 * variables carry no scheme. Preview deployments link to themselves unless APP_BASE_URL says otherwise.
 */
export function appBaseUrl(env: Env, requestOrigin?: string) {
  return full(env.APP_BASE_URL)
    || (env.VERCEL_ENV === "preview" ? full(env.VERCEL_BRANCH_URL || env.VERCEL_URL) : "")
    || full(env.NEXT_PUBLIC_SITE_URL)
    || full(env.VERCEL_PROJECT_PRODUCTION_URL)
    || full(requestOrigin);
}

export const isLocalAddress = (url: string) => /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(url);
