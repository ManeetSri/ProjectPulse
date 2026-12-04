"use client";
import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { play } from "@/lib/sound";
import { useFeedback } from "./feedback";

type Report = { configured?: boolean; status?: string; url?: string; error?: string };

/**
 * Sends a saved meeting to Google now and says what really happened. The meeting stays saved
 * whatever the outcome; nothing is called ready until Google has answered.
 */
export function useMeetSync() {
  const { toast, updateToast } = useFeedback();
  const router = useRouter();
  return useCallback(async function send(meetingId: string, what: "scheduled" | "updated" | "cancelled" | "retry") {
    const cancelled = what === "cancelled";
    const id = toast(cancelled ? "Removing it from Google Calendar…" : "Sending to Google Calendar…", "loading");
    const again = { label: "Retry", run: () => void send(meetingId, "retry") };
    try {
      const response = await fetch("/api/meetings/sync", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ meetingId, retry: what === "retry" }) });
      const report = (await response.json()) as Report & { error?: string };
      if (!response.ok) updateToast(id, `Saved, but it could not be sent to Google: ${report.error ?? "the request failed"}.`, "warning", again);
      else if (!report.configured) updateToast(id, "Saved, but Google Meet is not set up on this server, so nothing was sent.", "warning");
      else if (report.status === "synced") {
        updateToast(id, cancelled ? "Cancelled. Google has told the guests." : what === "updated" ? "Google Calendar is up to date." : "Google Meet is ready and invitations are sent.", "success");
        play("success");
      } else if (report.status === "failed") updateToast(id, `Saved, but Google did not accept it. ${report.error ?? ""}`.trim(), "warning", again);
      else updateToast(id, `Saved. ${report.error ?? "Google is still setting it up"}; this page updates when it is done.`, "info");
    } catch {
      updateToast(id, "Saved, but the request to Google was interrupted. It will be tried again.", "warning", again);
    }
    router.refresh();
  }, [toast, updateToast, router]);
}
