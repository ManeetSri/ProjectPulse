/** Runs once when a server instance starts. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { configurationProblems } = await import("./lib/startup-check");
  for (const problem of configurationProblems(process.env)) console.warn(`[config] ${problem}`);
}
