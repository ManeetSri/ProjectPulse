/** A small stand-in for the Gemini REST API on this computer. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export type Mode = "ok" | "garbage" | "empty" | "minute_limit" | "day_limit" | "down" | "hang" | "blocked" | "cut_off" | "no_schema";
export type Seen = { method: string; path: string; key: string | undefined; body: Record<string, any> | undefined }; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function startGemini(port = 0, key = "stand-in-key") {
  const seen: Seen[] = [];
  const control = { mode: "ok" as Mode, answer: null as unknown };
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : undefined;
      const sent = req.headers["x-goog-api-key"] as string | undefined;
      seen.push({ method: req.method!, path: req.url!, key: sent, body });
      const send = (status: number, data: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
      const fail = (status: number, state: string, message: string, details?: unknown) => send(status, { error: { code: status, status: state, message, details } });
      if (sent !== key) return fail(400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key.");
      if (!req.url!.includes("/models/gemini-")) return fail(404, "NOT_FOUND", "model is not found");
      if (req.method === "GET") return send(200, { name: "models/gemini" });
      const reply = (text: string, finishReason = "STOP") => send(200, { candidates: [{ content: { parts: [{ text }] }, finishReason }], usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 40, thoughtsTokenCount: 5 } });
      if (control.mode === "minute_limit") return fail(429, "RESOURCE_EXHAUSTED", "Resource has been exhausted", [{ quotaId: "GenerateRequestsPerMinutePerProjectPerModel" }]);
      if (control.mode === "day_limit") return fail(429, "RESOURCE_EXHAUSTED", "Quota exceeded", [{ quotaId: "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }]);
      if (control.mode === "down") return fail(503, "UNAVAILABLE", "The model is overloaded");
      if (control.mode === "hang") return;
      if (control.mode === "blocked") return send(200, { promptFeedback: { blockReason: "SAFETY" } });
      if (control.mode === "no_schema" && body.generationConfig.responseJsonSchema) return fail(400, "INVALID_ARGUMENT", "Unknown name responseJsonSchema: schema is not supported");
      if (control.mode === "garbage") return reply("Sure! Here is your answer.");
      if (control.mode === "empty") return reply("{}");
      if (control.mode === "cut_off") return reply("{\"answer\":\"half", "MAX_TOKENS");
      return reply(JSON.stringify(control.answer ?? answerFor(body)));
    });
  });
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, control, key,
    close: () => new Promise<void>((done) => { server.closeAllConnections(); server.close(() => done()); }),
  };
}

/** A plausible answer in whatever shape the request's schema asks for. */
function answerFor(body: Record<string, any>) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const schema = body.generationConfig.responseJsonSchema ?? JSON.parse(String(body.contents[0].parts[0].text).split("JSON schema of the answer:\n")[1]);
  const build = (s: any, name: string): unknown => { // eslint-disable-line @typescript-eslint/no-explicit-any
    if (s.type === "object") return Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, build(v, k)]));
    if (s.type === "array") return s.items.type === "object" ? [build(s.items, name)] : [`Example ${name}`];
    if (s.enum) return s.enum[0];
    return name === "key" ? "DEMO" : `Example ${name.replace(/_/g, " ")}`;
  };
  return build(schema, "answer");
}
