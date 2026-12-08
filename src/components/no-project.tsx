"use client";
import { FolderKanban } from "lucide-react";
import { canCreateProject } from "@/lib/permissions";
import { NewProjectButton } from "./dialogs/project-dialog";
import { Card, Empty } from "./ui";
import { useWorkspace } from "./workspace-context";

/** Why there is nothing to do yet, and who can change that. */
export function NoProject() {
  const ws = useWorkspace();
  if (canCreateProject(ws)) {
    return <Card><Empty icon={FolderKanban} title="Create a project first" hint="Tasks, bugs and sprints live inside a project." action={<NewProjectButton />} /></Card>;
  }
  const admins = ws.members.filter((m) => m.role === "owner" || m.role === "admin").map((m) => m.name).slice(0, 2);
  return (
    <Card>
      <Empty icon={FolderKanban} title="You are not on a project yet" hint={`Ask ${admins.join(" or ") || "your workspace admin"} to add you to one. Your work appears here as soon as they do.`} />
    </Card>
  );
}
