/** AI settings of this deployment. Read on the server only. Pure. */
export type AIConfig = {
  provider: "gemini"; apiKey: string; model: string; baseUrl: string; userCap: number; workspaceCap: number; timeoutMs: number;
  ready: boolean; problem: string;
};

/** The one place a default model is named. Change it with AI_MODEL. */
export const DEFAULT_MODEL = "gemini-3.5-flash-lite";
const LOOPBACK = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+$/;

export function readAIConfig(env: Record<string, string | undefined>): AIConfig {
  const get = (name: string) => env[name]?.trim() ?? "";
  const number = (name: string, fallback: number) => { const n = Number(get(name) || fallback); return Number.isInteger(n) && n >= 0 ? n : fallback; };
  const provider = (get("AI_PROVIDER") || "gemini").toLowerCase();
  const apiKey = get("GEMINI_API_KEY");
  const model = get("AI_MODEL") || DEFAULT_MODEL;
  // A stand-in for the provider may be used on this computer only, so a setting cannot send the key elsewhere.
  const standIn = get("AI_API_BASE");
  const problem = get("AI_ENABLED").toLowerCase() === "false" ? "AI is switched off for this deployment (AI_ENABLED=false)."
    : provider !== "gemini" ? `The AI provider "${provider}" is not supported.`
    : !apiKey ? "GEMINI_API_KEY is not set."
    : !/^[a-z0-9.\-]+$/i.test(model) ? "AI_MODEL is not a model name."
    : standIn && !LOOPBACK.test(standIn) ? "AI_API_BASE may only point at this computer." : "";
  return {
    provider: "gemini", apiKey, model, baseUrl: standIn && LOOPBACK.test(standIn) ? standIn : "https://generativelanguage.googleapis.com",
    userCap: number("AI_MAX_REQUESTS_PER_USER", 20), workspaceCap: number("AI_MAX_REQUESTS_PER_WORKSPACE", 100), timeoutMs: 40_000,
    ready: !problem, problem,
  };
}
