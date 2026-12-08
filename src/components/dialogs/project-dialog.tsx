"use client";
import { Plus } from "lucide-react";
import dynamic from "next/dynamic";
import { canCreateProject } from "@/lib/permissions";
import { Opening } from "../opening";
import { DialogButton, useLookups } from "../workspace-context";

/** The form is fetched when first opened: most visits to a page never open it. */
export const ProjectDialog = dynamic(() => import("./project-dialog-body").then((m) => m.ProjectDialog), { loading: Opening });

export function NewProjectButton() {
  const { ws } = useLookups();
  if (!canCreateProject(ws)) return null;
  return <DialogButton variant="primary" label={<><Plus size={15} />New project</>} dialog={(close) => <ProjectDialog onClose={close} />} />;
}
