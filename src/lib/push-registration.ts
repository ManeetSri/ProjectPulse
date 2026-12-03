/** What this browser remembers about its push registration, and what to do with it. Pure. */
export type Registration = { token: string; user: string };

export function readRegistration(stored: string | null): Registration | null {
  if (!stored) return null;
  try {
    const value = JSON.parse(stored) as Partial<Registration>;
    return value && typeof value.token === "string" && typeof value.user === "string" ? { token: value.token, user: value.user } : null;
  } catch {
    return null; // an older format held only the token; the person can switch push on again
  }
}

/**
 * On opening the app: "release" when the registration belongs to someone else who used this browser,
 * "replace" when Firebase issued a new token, otherwise nothing to do.
 */
export function syncAction(saved: Registration | null, user: string, currentToken: string | null): "none" | "release" | "replace" {
  if (!saved) return "none";
  if (saved.user !== user) return "release";
  return currentToken && currentToken !== saved.token ? "replace" : "none";
}
