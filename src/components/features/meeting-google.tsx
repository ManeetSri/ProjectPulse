"use client";
import { Copy, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { dateKey, fmtDate, safeZone } from "@/lib/format";
import { joinUrl, meetingState } from "@/lib/meetings";
import type { Meeting } from "@/lib/types";
import { ScopeChoice } from "../dialogs/google-meeting-dialog";
import { Modal, useFeedback } from "../feedback";
import { useMeetSync } from "../meet-sync";
import { Button, Notice } from "../ui";
import { must, useRun } from "../use-run";

export type SyncDetail = { error: string | null; next_attempt_at: string | null; skipped: { name: string; reason: string }[] };

export function useCopyLink() {
  const { toast } = useFeedback();
  return (url: string) => void navigator.clipboard.writeText(url).then(() => toast("Meet link copied"), () => toast("Copy failed. Select the link and copy it.", "error"));
}

export function CopyLinkButton({ meeting }: { meeting: Meeting }) {
  const copy = useCopyLink();
  const url = joinUrl(meeting);
  return url ? <Button onClick={() => copy(url)}><Copy size={14} />Copy link</Button> : null;
}

/** Says plainly which occurrences will be cancelled before anything happens. */
export function CancelMeetingDialog({ meeting, onClose }: { meeting: Meeting; onClose: () => void }) {
  const { run, busy } = useRun();
  const sync = useMeetSync();
  const [scope, setScope] = useState<"this" | "series">("this");
  const day = fmtDate(dateKey(meeting.starts_at, safeZone(meeting.timezone)));
  return (
    <Modal title={meeting.series_id ? "Cancel which meetings?" : `Cancel ${meeting.title}?`} onClose={onClose}>
      {meeting.series_id
        ? <ScopeChoice value={scope} onChange={setScope} verb="cancel" one={`Only the occurrence on ${day}. The rest of the series goes ahead.`} all="Every occurrence that has not ended. Past occurrences and their notes are kept." />
        : <p className="text-[13px] text-muted">Google removes it from calendars and tells the guests. Notes and files stay here.</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose}>Keep it</Button>
        <Button variant="danger" disabled={busy} onClick={async () => {
          if (!(await run((db) => must(db.rpc("cancel_meeting", { p_meeting: meeting.id, p_scope: scope }))))) return;
          onClose();
          void sync(meeting.id, "cancelled");
        }}>{!meeting.series_id ? "Cancel meeting" : scope === "series" ? "Cancel the whole series" : "Cancel this occurrence"}</Button>
      </div>
    </Modal>
  );
}

/** Where a Google meeting stands. While a link is still being made, the page asks again on its own. */
export function GoogleSyncNotice({ meeting, detail, manages }: { meeting: Meeting; detail: SyncDetail | null; manages: boolean }) {
  const router = useRouter();
  const sync = useMeetSync();
  const pending = meeting.sync_status === "pending";
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!pending || tries >= 8) return;
    const timer = setTimeout(async () => {
      if (manages) await fetch("/api/meetings/sync", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ meetingId: meeting.id }) }).catch(() => {});
      router.refresh();
      setTries((n) => n + 1);
    }, 4000 + tries * 3000);
    return () => clearTimeout(timer);
  }, [pending, tries, manages, meeting.id, router]);

  const state = meetingState(meeting);
  if (meeting.sync_status === "failed") {
    return (
      <Notice tone="danger">
        <span className="font-medium">Google Calendar does not have the latest version of this meeting.</span> {detail?.error ?? "The administrator or organiser can retry."}
        {manages && <Button small className="ml-2" onClick={() => void sync(meeting.id, "retry")}><RefreshCw size={12} />Retry</Button>}
      </Notice>
    );
  }
  if (!pending) return null;
  return (
    <Notice tone="warning">
      <span className="font-medium">{state.value === "setting_up" ? "Setting up Google Meet." : state.value === "cancelled" ? "Telling Google about the cancellation." : "Updating Google Calendar."}</span>{" "}
      {detail?.error ?? (state.value === "setting_up" ? "The join button appears once Google has created the link." : "This usually takes a few seconds.")}
      {manages && <Button small className="ml-2" onClick={() => void sync(meeting.id, "updated")}>Check now</Button>}
    </Notice>
  );
}
