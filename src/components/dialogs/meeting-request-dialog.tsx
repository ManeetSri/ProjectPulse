"use client";
import { CalendarPlus } from "lucide-react";
import dynamic from "next/dynamic";
import { canRequestMeeting } from "@/lib/permissions";
import { Opening } from "../opening";
import { DialogButton, useLookups } from "../workspace-context";

/** The form is fetched when first opened: most visits to a page never open it. */
export const MeetingRequestDialog = dynamic(() => import("./meeting-request-dialog-body").then((m) => m.MeetingRequestDialog), { loading: Opening });

export function RequestMeetingButton({ projectId, small }: { projectId?: string; small?: boolean }) {
  const { ws } = useLookups();
  if (!canRequestMeeting(ws, projectId)) return null;
  return <DialogButton variant="primary" small={small} label={<><CalendarPlus size={15} />Request meeting</>} dialog={(close) => <MeetingRequestDialog projectId={projectId} onClose={close} />} />;
}
