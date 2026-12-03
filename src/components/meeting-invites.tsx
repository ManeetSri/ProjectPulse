"use client";
import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { play } from "@/lib/sound";
import { useFeedback } from "./feedback";

type Report = { upgraded?: boolean; configured?: boolean; total?: number; sent?: number; failed?: number; waiting?: number; skipped?: number; problem?: string; error?: string };
export type InviteReason = "new" | "update" | "cancel" | "retry";

const people = (n: number) => `${n} ${n === 1 ? "participant" : "participants"}`;

/**
 * Sends a saved meeting's invitations and says what really happened: the meeting stays saved
 * whatever the outcome, and nothing is called sent unless the email service accepted it.
 */
export function useMeetingInvites() {
  const { toast, updateToast, dismissToast } = useFeedback();
  const router = useRouter();
  return useCallback(async function send(meetingId: string, reason: InviteReason) {
    const noun = reason === "cancel" ? "Cancellation" : reason === "update" ? "Update" : "Invitation";
    const saved = reason === "cancel" ? "The meeting is cancelled" : reason === "retry" ? "The meeting is unchanged" : "The meeting is saved";
    const id = toast(`Sending ${noun.toLowerCase()} email…`, "loading");
    const again = { label: "Retry", run: () => void send(meetingId, "retry") };
    try {
      const response = await fetch("/api/meetings/invitations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ meetingId, retry: reason === "retry" }) });
      const report = (await response.json()) as Report;
      if (!response.ok) updateToast(id, `${saved}, but email could not be sent: ${report.error ?? "the request failed"}.`, "warning", again);
      else if (report.upgraded === false || !report.total) dismissToast(id);
      else if (!report.configured) updateToast(id, `${saved}. Email is not set up, so no ${noun.toLowerCase()} email was sent.`, "warning");
      else if (report.failed) updateToast(id, `${saved}, but ${report.failed} of ${report.total} emails could not be sent. ${report.problem ?? ""}`.trim(), "warning", again);
      else if (report.waiting) updateToast(id, `${saved}. ${report.waiting} ${report.waiting === 1 ? "email is" : "emails are"} waiting to be retried.`, "info");
      else if (report.sent) { updateToast(id, `${noun} email accepted for ${people(report.sent)}.`, "success"); play("success"); }
      else dismissToast(id);
    } catch {
      updateToast(id, `${saved}, but the email request was interrupted.`, "warning", again);
    }
    router.refresh();
  }, [toast, updateToast, dismissToast, router]);
}
