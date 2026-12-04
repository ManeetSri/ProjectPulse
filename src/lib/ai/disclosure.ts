/**
 * What people agree to before project text leaves ProjectPulse. Pure. A material change here goes
 * with a new app.ai_disclosure_version() in the database, so consent is asked again.
 */
export const AI_DISCLOSURE = [
  "When someone asks for AI help, the relevant project text (such as requirements, task and bug descriptions and meeting records) is sent to Google's Gemini API.",
  "On Google's free tier, Google may use what is sent to improve its products and human reviewers may read it. Do not use AI on confidential or personal information. A billing-enabled Google project has different terms, and its use is charged by Google.",
  "Google's terms require paid services for applications offered to users in the European Economic Area, Switzerland or the United Kingdom.",
  "Names and email addresses of members are not added to what is sent, and passwords, keys and email addresses found in text are removed on a best-effort basis. Text people type may still contain information about people.",
  "AI answers can be wrong. They are drafts: nothing changes until a person reviews and applies them.",
];

export const AI_STATUS_LABELS: Record<string, string> = {
  ok: "Answered", pending: "Not finished", rate_limited: "Provider busy", provider_quota: "Provider quota used up", timeout: "Timed out", unavailable: "Provider unavailable",
  auth: "Key rejected", model: "Model not found", blocked: "Declined by provider", invalid_response: "Unusable answer", too_large: "Too long", not_configured: "Not configured", error: "Failed",
};
