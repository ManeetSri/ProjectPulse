"use client";
import { Video } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { fmtDateTime } from "@/lib/format";
import type { ZoomStatus } from "@/lib/types";
import { useFeedback } from "../feedback";
import { Badge, Button, Card, Notice, Row } from "../ui";
import { useLookups } from "../workspace-context";

/** The one Zoom account that hosts every meeting. Its credentials stay in the server's settings. */
export function ZoomSettings({ status, problems }: { status: ZoomStatus; problems: string[] }) {
  const { ws } = useLookups();
  const { confirm, toast } = useFeedback();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const connected = status.state === "connected";
  const zone = ws.profile.timezone;
  const call = async (path: string, done: string) => {
    setBusy(true);
    try {
      const response = await fetch(path, { method: "POST" });
      const body = (await response.json()) as { error?: string };
      toast(response.ok ? done : body.error ?? "It did not work", response.ok ? "success" : "error");
    } catch { toast("Could not reach the server", "error"); }
    setBusy(false);
    router.refresh();
  };
  const disconnect = async () => {
    if (!(await confirm({ title: "Disconnect Zoom?", body: "No meeting in any workspace can be scheduled or changed until Zoom is connected again. Meetings already in Zoom stay there.", confirmLabel: "Disconnect", danger: true }))) return;
    await call("/api/zoom/disconnect", "Disconnected");
  };
  return (
    <Card title="Zoom" description="One Zoom account hosts every ProjectPulse meeting. ProjectPulse emails the invitations. The person who schedules is recorded here; the meeting is not in their own Zoom account.">
      <p className="mb-2 flex items-center gap-2"><Video size={16} className="text-accent-text" aria-hidden /><Badge dot tone={connected ? "success" : "danger"}>{connected ? "Connected" : status.state === "reconnect_required" ? "Needs reconnecting" : "Not connected"}</Badge></p>
      {status.can_manage ? (
        <>
          <dl className="mb-3">
            <Row label="Account">{status.account_email ?? "—"}</Row>
            <Row label="Connected">{status.connected_at ? fmtDateTime(status.connected_at, zone) : "—"}</Row>
            <Row label="Last success">{status.last_success_at ? fmtDateTime(status.last_success_at, zone) : "—"}</Row>
          </dl>
          {status.last_error && <div className="mb-3"><Notice tone="warning">{status.last_error}</Notice></div>}
          {problems.length > 0 && <div className="mb-3"><Notice tone="danger">The server cannot connect yet: {problems.join(" ")} See SETUP.md.</Notice></div>}
          <div className="flex flex-wrap gap-2">
            {problems.length === 0 && <Button variant="primary" disabled={busy} onClick={() => void call("/api/zoom/connect", "Zoom is connected")}>{status.state === "disconnected" ? "Connect Zoom" : "Check and reconnect"}</Button>}
            {status.state !== "disconnected" && <Button variant="danger" disabled={busy} onClick={() => void disconnect()}>Disconnect</Button>}
          </div>
        </>
      ) : (
        <p className="text-xs text-muted">{connected ? "Meetings can be scheduled." : "Meetings cannot be scheduled at the moment."} The connection covers every workspace, so only the administrator named for this installation can see the account or change it.</p>
      )}
    </Card>
  );
}
