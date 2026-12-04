/** The browser's one call to the assistant. */
import type { Proposal } from "@/lib/ai/features";

export type AIResult = { requestId: string; output: Proposal; model: string };

export async function requestAI(body: Record<string, unknown>, signal?: AbortSignal): Promise<AIResult | { error: string }> {
  try {
    const response = await fetch("/api/ai/run", { method: "POST", headers: { "content-type": "application/json" }, signal, body: JSON.stringify(body) });
    const data = (await response.json().catch(() => ({}))) as Partial<AIResult> & { error?: string };
    return response.ok && data.output ? (data as AIResult) : { error: data.error ?? "The request could not be completed. You can carry on without AI." };
  } catch (e) {
    return { error: (e as Error).name === "AbortError" ? "" : "Could not reach the server. Check your connection, or carry on without AI." };
  }
}
