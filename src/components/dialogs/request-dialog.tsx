"use client";
import { Plus } from "lucide-react";
import dynamic from "next/dynamic";
import { canAny, canp, isWritable } from "@/lib/permissions";
import { Opening } from "../opening";
import { DialogButton, useLookups } from "../workspace-context";

/** The form is fetched when first opened: most visits to a page never open it. */
export const RequestDialog = dynamic(() => import("../features/requests").then((m) => m.RequestDialog), { loading: Opening });

export function NewRequestButton({ projectId, small }: { projectId?: string; small?: boolean }) {
  const { ws } = useLookups();
  const allowed = isWritable(ws) && (projectId ? canp(ws, projectId, "client_request.create") : canAny(ws, "client_request.create"));
  if (!allowed) return null;
  return <DialogButton variant="primary" small={small} label={<><Plus size={15} />New request</>} dialog={(close) => <RequestDialog projectId={projectId} onClose={close} />} />;
}
