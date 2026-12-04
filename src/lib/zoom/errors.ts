/**
 * What a failed call to Zoom means for the job. The wording is the application's own, so nothing
 * Zoom replies with (which can name accounts) is stored or shown.
 */
export type Outcome = "retry" | "rejected" | "blocked";

export class ZoomError extends Error {
  constructor(public outcome: Outcome, message: string, public status = 0, public code = 0) { super(message); }
}

export function classify(status: number, code = 0): ZoomError {
  if (status === 401 || code === 124) return new ZoomError("blocked", "Zoom no longer accepts the credentials. Check them and connect again.", status, code);
  // 4700-4711: the app is missing a permission (scope).
  if (code === 4700 || code === 4711) return new ZoomError("blocked", "The Zoom app is missing a permission. Add the scopes listed in SETUP.md and activate it again.", status, code);
  if (status === 429) return new ZoomError("retry", "Zoom's usage limit is reached. It will be tried again.", status, code);
  if (status >= 500) return new ZoomError("retry", "Zoom is temporarily unavailable. It will be tried again.", status, code);
  if (status === 404) return new ZoomError("rejected", "Zoom no longer has that meeting.", status, code);
  if (status === 400) return new ZoomError("rejected", "Zoom refused the meeting details. Check the title and times.", status, code);
  return new ZoomError("rejected", `Zoom refused the request (${status})`, status, code);
}
