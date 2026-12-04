"use client";
import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { play } from "@/lib/sound";
import { useFeedback } from "./feedback";

type Report = { configured?: boolean; emailed?: boolean; status?: string; url?: string; error?: string };

/**
 * Sends a saved meeting to Zoom now and says what really happened. The meeting stays saved
 * whatever the outcome; nothing is called ready until Zoom has answered.
 */
export function useMeetSync() {
  const { toast, updateToast } = useFeedback();
  const router = useRouter();
  return useCallback(async function send(meetingId: string, what: "scheduled" | "updated" | "cancelled" | "retry") {
    const cancelled = what === "cancelled";
    const id = toast(cancelled ? "Cancelling in Zoom…" : "Sending to Zoom…", "loading");
    const again = { label: "Retry", run: () => void send(meetingId, "retry") };
    try {
      const response = await fetch("/api/meetings/sync", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ meetingId, retry: what === "retry" }) });
      const report = (await response.json()) as Report & { error?: string };
      if (!response.ok) updateToast(id, `Saved, but it could not be sent to Zoom: ${report.error ?? "the request failed"}.`, "warning", again);
      else if (!report.configured) updateToast(id, "Saved, but Zoom is not set up on this server, so nothing was sent.", "warning");
      else if (report.status === "synced") {
        updateToast(id, cancelled ? `Cancelled.${report.emailed ? " Everyone invited is being told." : ""}` : `${what === "updated" ? "Zoom is up to date." : "The Zoom meeting is ready."}${report.emailed ? " Invitations are on their way." : " Invitations are waiting to be emailed."}`, "success");
        play("success");
      } else if (report.status === "failed") updateToast(id, `Saved, but Zoom did not accept it. ${report.error ?? ""}`.trim(), "warning", again);
      else updateToast(id, `Saved. ${report.error ?? "Zoom is still setting it up"}; this page updates when it is done.`, "info");
    } catch {
      updateToast(id, "Saved, but the request to Zoom was interrupted. It will be tried again.", "warning", again);
    }
    router.refresh();
  }, [toast, updateToast, router]);
}
