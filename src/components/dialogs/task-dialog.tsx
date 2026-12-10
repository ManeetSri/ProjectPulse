"use client";
import { Plus } from "lucide-react";
import dynamic from "next/dynamic";
import { canCreateTask } from "@/lib/permissions";
import { Opening } from "../opening";
import { DialogButton, useLookups } from "../workspace-context";

export type TaskDefaults = { project_id?: string; sprint_id?: string; status?: string; parent_id?: string; milestone_id?: string; title?: string; description?: string };

/** The form is fetched when first opened: most visits to a page never open it. */
export const TaskDialog = dynamic(() => import("./task-dialog-body").then((m) => m.TaskDialog), { loading: Opening });

export function NewTaskButton({ defaults, label = "New task", small, secondary }: { defaults?: TaskDefaults; label?: string; small?: boolean; /** Where another action on the screen is the main one. */ secondary?: boolean }) {
  const { ws } = useLookups();
  if (!canCreateTask(ws, defaults?.project_id)) return null;
  return <DialogButton variant={secondary ? "secondary" : "primary"} small={small} label={<><Plus size={15} />{label}</>} dialog={(close) => <TaskDialog defaults={defaults} onClose={close} />} />;
}
