import Link from "next/link";
import { PROJECT_STATUSES } from "@/lib/constants";
import { fmtDate } from "@/lib/format";
import type { Project } from "@/lib/types";
import { Card, Notice, Row, Status, textLink } from "./ui";

/** A project the viewer may know about but is not on: what it is, and none of its work. */
export function ProjectSummary({ project, base }: { project: Project; base: string }) {
  return (
    <div className="max-w-3xl space-y-4">
      <p className="text-xs text-muted"><Link href={`${base}/projects`} className={textLink}>Projects</Link> / {project.name}</p>
      <div>
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted"><span className="font-mono">{project.key}</span><Status options={PROJECT_STATUSES} value={project.status} /></p>
        <h1 className="mt-1 text-[21px] leading-7 font-semibold tracking-tight break-words">{project.name}</h1>
      </div>
      <Notice>You are not on this project, so you can see what it is but not its work, files or team. A workspace admin can add you.</Notice>
      <Card title="About">
        <p className="mb-3 text-[13px] whitespace-pre-line">{project.description || "No description."}</p>
        <dl>
          <Row label="Client company">{project.client_name || "—"}</Row>
          <Row label="Start date">{fmtDate(project.start_date)}</Row>
          <Row label="Due date">{fmtDate(project.deadline)}</Row>
        </dl>
      </Card>
    </div>
  );
}
