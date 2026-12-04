import { ShieldAlert } from "lucide-react";
import Link from "next/link";
import { buttonClass, Card, Empty } from "./ui";

/**
 * Shown where someone opens a page their role does not include, instead of a silent redirect.
 * It names the section they asked for and nothing about what is in it.
 */
export function AccessDenied({ workspaceId, what }: { workspaceId: string; what: string }) {
  return (
    <Card>
      <Empty icon={ShieldAlert} title={`You don't have access to ${what}`} hint="Your role in this workspace doesn't include it. A workspace admin can help if you need it."
        action={<Link href={`/w/${workspaceId}/overview`} className={buttonClass("primary")}>Back to the dashboard</Link>} />
    </Card>
  );
}
