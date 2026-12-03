/** A calendar invitation (RFC 5545, sent per RFC 5546 and RFC 6047). Times are written in UTC. Pure. */
export type Calendar = { method: "REQUEST" | "CANCEL"; content: string };

export type Invite = {
  method: Calendar["method"];
  uid: string;
  sequence: number;
  start: string;
  end: string;
  title: string;
  description: string;
  location: string;
  organizer: { name: string; email: string };
  /** The mailbox that actually sends, when it is not the organizer's own. */
  sentBy: string;
  /** Only the person being written to: other people's addresses are not disclosed. */
  attendee: { name: string; email: string };
  now: Date;
};

const stamp = (value: string | Date) => new Date(value).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const text = (value: string) => value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
/** Quoted parameter values cannot contain quotes or line breaks. */
const param = (value: string) => `"${value.replace(/["\r\n\u0000-\u001f]/g, " ").trim().slice(0, 100)}"`;
const address = (value: string) => value.replace(/[^A-Za-z0-9.!#$%&'*+/=?^_`{|}~@-]/g, "");

/** Lines longer than 75 bytes continue on the next line, never splitting a character. */
export function fold(line: string) {
  const out: string[] = [];
  let current = "";
  for (const char of line) {
    if (Buffer.byteLength(current + char) > (out.length ? 74 : 75)) { out.push(current); current = ""; }
    current += char;
  }
  out.push(current);
  return out.join("\r\n ");
}

export function calendarInvite(i: Invite): Calendar {
  const cancelled = i.method === "CANCEL";
  const lines = [
    "BEGIN:VCALENDAR", "PRODID:-//ProjectPulse//Meetings//EN", "VERSION:2.0", "CALSCALE:GREGORIAN", `METHOD:${i.method}`,
    "BEGIN:VEVENT",
    `UID:${i.uid}`,
    `DTSTAMP:${stamp(i.now)}`,
    `SEQUENCE:${i.sequence}`,
    `DTSTART:${stamp(i.start)}`,
    `DTEND:${stamp(i.end)}`,
    `SUMMARY:${text(i.title)}`,
    ...(i.description ? [`DESCRIPTION:${text(i.description)}`] : []),
    ...(i.location ? [`LOCATION:${text(i.location)}`] : []),
    `ORGANIZER;CN=${param(i.organizer.name)}${i.sentBy && i.sentBy !== i.organizer.email ? `;SENT-BY="mailto:${address(i.sentBy)}"` : ""}:mailto:${address(i.organizer.email)}`,
    `ATTENDEE;CN=${param(i.attendee.name || i.attendee.email)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:${address(i.attendee.email)}`,
    `STATUS:${cancelled ? "CANCELLED" : "CONFIRMED"}`,
    "TRANSP:OPAQUE",
    "END:VEVENT", "END:VCALENDAR",
  ];
  return { method: i.method, content: `${lines.map(fold).join("\r\n")}\r\n` };
}

/** The same identifier for the life of a meeting, which is how calendars match an update or cancellation. */
export const meetingUid = (meetingId: string) => `meeting-${meetingId}@projectpulse`;
