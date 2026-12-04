/** The few Calendar API calls the application makes, always on the connected account's own calendar. */
import type { GoogleConfig } from "./config";
import { classify, GoogleError } from "./errors";

export type Attendee = { email: string; displayName?: string; responseStatus?: string };
export type GoogleEvent = {
  id?: string; status?: string; summary?: string; description?: string; recurrence?: string[];
  start?: { dateTime?: string; timeZone?: string }; end?: { dateTime?: string; timeZone?: string };
  attendees?: Attendee[]; guestsCanSeeOtherGuests?: boolean; guestsCanInviteOthers?: boolean; hangoutLink?: string;
  conferenceData?: {
    createRequest?: { requestId: string; conferenceSolutionKey: { type: "hangoutsMeet" }; status?: { statusCode?: "pending" | "success" | "failure" } };
    entryPoints?: { entryPointType?: string; uri?: string }[];
  };
};

/** Version 1 is what lets conference details be read and created. Google sends the invitations. */
const WRITE = "conferenceDataVersion=1&sendUpdates=all";

export function calendar(config: GoogleConfig, accessToken: string) {
  const events = `${config.calendarUrl}/calendars/primary/events`;
  async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetch(url, { method, signal: AbortSignal.timeout(10_000), headers: { authorization: `Bearer ${accessToken}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    } catch {
      // It may or may not have arrived. Every write here is safe to repeat.
      throw new GoogleError("retry", "Google could not be reached. It will be tried again.");
    }
    if (response.status === 204) return {} as T;
    const data = (await response.json().catch(() => ({}))) as { error?: { errors?: { reason?: string }[]; status?: string } };
    if (!response.ok) throw classify(response.status, data.error?.errors?.[0]?.reason ?? data.error?.status ?? "");
    return data as T;
  }
  const one = (id: string) => `${events}/${encodeURIComponent(id)}`;
  return {
    get: (id: string) => call<GoogleEvent>("GET", one(id)),
    insert: (event: GoogleEvent) => call<GoogleEvent>("POST", `${events}?${WRITE}`, event),
    patch: (id: string, event: GoogleEvent) => call<GoogleEvent>("PATCH", `${one(id)}?${WRITE}`, event),
    remove: (id: string) => call<unknown>("DELETE", `${one(id)}?sendUpdates=all`),
    instance: async (seriesId: string, originalStart: string) =>
      (await call<{ items?: GoogleEvent[] }>("GET", `${one(seriesId)}/instances?showDeleted=true&originalStart=${encodeURIComponent(originalStart)}`)).items?.[0],
  };
}
export type Calendar = ReturnType<typeof calendar>;

export const meetLink = (event: GoogleEvent) => event.conferenceData?.entryPoints?.find((e) => e.entryPointType === "video")?.uri ?? event.hangoutLink ?? "";
