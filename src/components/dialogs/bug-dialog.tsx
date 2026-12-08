"use client";
import { Bug as BugIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { canReportBug } from "@/lib/permissions";
import { Opening } from "../opening";
import { DialogButton, useLookups } from "../workspace-context";

/** The form is fetched when first opened: most visits to a page never open it. */
export const BugDialog = dynamic(() => import("./bug-dialog-body").then((m) => m.BugDialog), { loading: Opening });

export function NewBugButton({ projectId, taskId, label = "Report bug", variant = "primary", small }: { projectId?: string; taskId?: string; label?: string; variant?: "primary" | "secondary"; small?: boolean }) {
  const { ws } = useLookups();
  if (!canReportBug(ws, projectId)) return null;
  return <DialogButton variant={variant} small={small} label={<><BugIcon size={15} />{label}</>} dialog={(close) => <BugDialog projectId={projectId} taskId={taskId} onClose={close} />} />;
}
