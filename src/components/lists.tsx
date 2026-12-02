/** Server-rendered list blocks shared by dashboards and project pages. */
import Link from "next/link";
import { BUG_STATUSES, MEETING_TYPES, SEVERITIES, optionOf } from "@/lib/constants";
import { fmtDateTime } from "@/lib/format";
import type { Bug, Meeting } from "@/lib/types";
import { Badge, Empty, Status } from "./ui";

export function BugLines({ bugs, base, empty = "No bugs here." }: { bugs: Bug[]; base: string; empty?: string }) {
  if (!bugs.length) return <Empty title={empty} />;
  return (
    <ul className="divide-y divide-line">
      {bugs.map((b) => (
        <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <Link href={`${base}/bugs/${b.id}`} className="min-w-0 flex-1 truncate text-sm font-medium hover:underline"><span className="mr-2 text-muted">{b.key}</span>{b.title}</Link>
          <span className="flex gap-1.5"><Status options={SEVERITIES} value={b.severity} /><Status options={BUG_STATUSES} value={b.status} /></span>
        </li>
      ))}
    </ul>
  );
}

export function MeetingLines({ meetings, base, zone, empty = "No upcoming meetings." }: { meetings: Meeting[]; base: string; zone: string; empty?: string }) {
  if (!meetings.length) return <Empty title={empty} />;
  return (
    <ul className="divide-y divide-line">
      {meetings.map((m) => (
        <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <div className="min-w-0 flex-1">
            <Link href={`${base}/meetings/${m.id}`} className="block truncate text-sm font-medium hover:underline">{m.title}</Link>
            <p className="text-xs text-muted">{fmtDateTime(m.starts_at, zone)} · {optionOf(MEETING_TYPES, m.meeting_type).label}</p>
          </div>
          {m.status !== "scheduled" && <Badge>{m.status}</Badge>}
        </li>
      ))}
    </ul>
  );
}
