/** Google Gemini over REST. The key travels in a header, never in an address. Server only. */
import type { AIConfig } from "./config";
import { AIError } from "./errors";
import type { AIProvider, Generation } from "./provider";

type Reply = {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  error?: { status?: string; message?: string; details?: unknown };
};

/** Google's wording is only used to choose between our own messages; it is never shown or stored. */
export function classifyGemini(status: number, error: Reply["error"]): AIError {
  if (status === 429) return new AIError(/per ?day|perday|daily/i.test(`${error?.message ?? ""} ${JSON.stringify(error?.details ?? "")}`) ? "provider_quota" : "rate_limited");
  if (status === 401 || status === 403 || /api key/i.test(error?.message ?? "")) return new AIError("auth");
  if (status === 404) return new AIError("model");
  if (status === 413) return new AIError("too_large");
  if (status === 408 || status === 504) return new AIError("timeout");
  if (status >= 500) return new AIError("unavailable");
  return new AIError("invalid_response");
}

export function geminiProvider(config: AIConfig): AIProvider {
  const model = `${config.baseUrl}/v1beta/models/${encodeURIComponent(config.model)}`;
  async function call(url: string, body: unknown, signal?: AbortSignal) {
    let response: Response;
    try {
      response = await fetch(url, {
        method: body ? "POST" : "GET", signal: signal ?? AbortSignal.timeout(config.timeoutMs),
        headers: { "x-goog-api-key": config.apiKey, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      throw new AIError((e as Error).name === "TimeoutError" || (e as Error).name === "AbortError" ? "timeout" : "unavailable");
    }
    return { status: response.status, ok: response.ok, data: (await response.json().catch(() => ({}))) as Reply };
  }
  return {
    name: "gemini",
    model: config.model,
    async check() {
      const reply = await call(model, null, AbortSignal.timeout(10_000));
      if (!reply.ok) throw classifyGemini(reply.status, reply.data.error);
    },
    async generate({ system, prompt, schema, signal }): Promise<Generation> {
      const request = (strict: boolean) => ({
        systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", maxOutputTokens: 8192, ...(strict ? { responseJsonSchema: schema } : {}) },
      });
      let reply = await call(`${model}:generateContent`, request(true), signal);
      // The schema is also in the prompt, so a model that rejects the schema field can still answer.
      if (reply.status === 400 && /schema/i.test(reply.data.error?.message ?? "")) reply = await call(`${model}:generateContent`, request(false), signal);
      if (!reply.ok) throw classifyGemini(reply.status, reply.data.error);
      const candidate = reply.data.candidates?.[0];
      if (reply.data.promptFeedback?.blockReason || ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"].includes(candidate?.finishReason ?? "")) throw new AIError("blocked");
      if (candidate?.finishReason === "MAX_TOKENS") throw new AIError("invalid_response");
      const text = (candidate?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("");
      if (!text.trim()) throw new AIError("invalid_response");
      const usage = reply.data.usageMetadata;
      return { text, inputTokens: usage?.promptTokenCount ?? null, outputTokens: usage ? (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0) : null };
    },
  };
}
