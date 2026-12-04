/** Every way a request for help can fail, in the application's own words. */
export type AIErrorCode =
  | "not_configured" | "disabled" | "needs_consent" | "forbidden" | "quota_user" | "quota_workspace" | "quota_month" | "provider_quota" | "rate_limited"
  | "timeout" | "unavailable" | "auth" | "model" | "blocked" | "invalid_response" | "too_large" | "incomplete";

export const AI_MESSAGES: Record<AIErrorCode, string> = {
  not_configured: "AI is not set up on this server yet. Everything else works as usual.",
  disabled: "AI is switched off for this workspace. An owner or admin can turn it on in Settings.",
  needs_consent: "Accept the AI processing notice first.",
  forbidden: "Your role doesn't include this AI action.",
  quota_user: "You have used today's AI requests. They reset at midnight UTC. You can carry on without AI.",
  quota_workspace: "This workspace has used today's AI requests. They reset at midnight UTC. You can carry on without AI.",
  quota_month: "This workspace has used this month's AI requests. They reset on the first of the month (UTC). You can carry on without AI.",
  provider_quota: "The AI provider's daily free allowance is used up. You can carry on without AI and try again tomorrow.",
  rate_limited: "The AI provider is receiving too many requests. Wait a minute and try again.",
  timeout: "The AI provider took too long to answer. Try again, or ask for less.",
  unavailable: "The AI provider is unavailable at the moment. Try again later.",
  auth: "The AI provider refused the server's key. An administrator needs to check it.",
  model: "The configured AI model is not available. An administrator needs to check AI_MODEL.",
  blocked: "The AI provider declined to answer that.",
  invalid_response: "The AI answer could not be used. Try again, perhaps with a shorter request.",
  too_large: "That is too much text for one request. Shorten it and try again.",
  incomplete: "Fill in the required fields first.",
};

export const AI_HTTP: Partial<Record<AIErrorCode, number>> = {
  forbidden: 403, disabled: 403, needs_consent: 400, quota_user: 429, quota_workspace: 429, quota_month: 429, provider_quota: 429, rate_limited: 429, too_large: 413, incomplete: 400,
  not_configured: 503, unavailable: 502, timeout: 504, auth: 502, model: 502, blocked: 422, invalid_response: 502,
};

export class AIError extends Error {
  constructor(public code: AIErrorCode) { super(AI_MESSAGES[code]); }
}
