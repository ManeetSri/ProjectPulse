import "server-only";
import { readAIConfig } from "./config";
import { geminiProvider } from "./gemini";

export const aiConfig = () => readAIConfig(process.env);
/** The one place a provider is chosen. Another provider is added here and nowhere else. */
export function aiProvider() {
  const config = aiConfig();
  return config.ready ? geminiProvider(config) : null;
}
