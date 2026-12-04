/**
 * What a failed call to Google means for the job. The wording is the application's own, so nothing
 * Google replies with (which can quote addresses) is stored or shown.
 */
export type Outcome = "retry" | "rejected" | "blocked";

export class GoogleError extends Error {
  constructor(public outcome: Outcome, message: string, public status = 0, public reason = "") { super(message); }
}

export function classify(status: number, reason = ""): GoogleError {
  if (status === 401) return new GoogleError("blocked", "Google no longer accepts the connection. Reconnect the account.", status, reason);
  if (status === 429 || /ratelimit|quotaexceeded|backenderror/i.test(reason) || status >= 500) {
    return new GoogleError("retry", /quota/i.test(reason) ? "Google's usage limit is reached. It will be tried again." : "Google is temporarily unavailable. It will be tried again.", status, reason);
  }
  if (status === 403) return new GoogleError("rejected", "The connected account is not allowed to do this. Reconnect it and approve calendar access.", status, reason);
  if (status === 400) return new GoogleError("rejected", "Google refused the meeting details. Check the attendee addresses and times.", status, reason);
  return new GoogleError("rejected", `Google refused the request (${status})`, status, reason);
}
