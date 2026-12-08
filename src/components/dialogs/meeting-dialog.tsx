"use client";
import { CalendarPlus } from "lucide-react";
import dynamic from "next/dynamic";
import { canScheduleMeeting } from "@/lib/permissions";
import { Opening } from "../opening";
import { DialogButton, useLookups } from "../workspace-context";
import { RequestMeetingButton } from "./meeting-request-dialog";

/** The form is fetched when first opened: most visits to a page never open it. */
export const MeetingDialog = dynamic(() => import("./meeting-dialog-body").then((m) => m.MeetingDialog), { loading: Opening });

export function NewMeetingButton({ projectId, date, label = "Schedule meeting", small }: { projectId?: string; date?: string; label?: string; small?: boolean }) {
  const { ws } = useLookups();
  if (!canScheduleMeeting(ws, projectId)) return <RequestMeetingButton projectId={projectId} small={small} />;
  return <DialogButton variant="primary" small={small} label={<><CalendarPlus size={15} />{label}</>} dialog={(close) => <MeetingDialog projectId={projectId} date={date} onClose={close} />} />;
}
