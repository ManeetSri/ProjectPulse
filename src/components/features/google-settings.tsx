"use client";
import { Video } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { fmtDateTime } from "@/lib/format";
import type { GoogleStatus } from "@/lib/types";
import { useFeedback } from "../feedback";
import { Badge, Button, buttonClass, Card, Notice, Row } from "../ui";
import { useLookups } from "../workspace-context";

const RESULTS: Record<string, { tone: "success" | "danger" | "warning"; text: string }> = {
  connected: { tone: "success", text: "Google Meet is connected." },
  declined: { tone: "warning", text: "The connection was not approved at Google." },
  expired: { tone: "warning", text: "That connection attempt expired. Start again." },
  "no-calendar": { tone: "danger", text: "Calendar access was not granted. Connect again and leave the calendar permission ticked." },
  "not-allowed": { tone: "danger", text: "Only the named administrator can manage this connection." },
  "not-configured": { tone: "danger", text: "The server is missing its Google settings." },
  failed: { tone: "danger", text: "Google could not be connected. Try again." },
};

/** The one Google account that owns every meeting. Tokens stay on the server. */
export function GoogleSettings({ status, problems, result }: { status: GoogleStatus; problems: string[]; result?: string }) {
  const { ws } = useLookups();
  const { confirm, toast } = useFeedback();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const connected = status.state === "connected";
  const zone = ws.profile.timezone;
  const connect = `/api/google/connect?workspace=${ws.workspace.id}`;
  const outcome = result ? RESULTS[result] : undefined;
  const disconnect = async () => {
    if (!(await confirm({ title: "Disconnect Google Meet?", body: "No meeting in any workspace can be scheduled or changed until an account is connected again. Meetings already in Google Calendar stay there.", confirmLabel: "Disconnect", danger: true }))) return;
    setBusy(true);
    try {
      const response = await fetch("/api/google/disconnect", { method: "POST" });
      const body = (await response.json()) as { error?: string; revoked?: boolean };
      if (!response.ok) toast(body.error ?? "It could not be disconnected", "error");
      else toast(body.revoked ? "Disconnected" : "Disconnected here. Also remove the access in the Google account's security settings.", body.revoked ? "success" : "warning");
    } catch { toast("Could not reach the server", "error"); }
    setBusy(false);
    router.refresh();
  };
  return (
    <div className="space-y-4">
      {outcome && <Notice tone={outcome.tone}>{outcome.text}</Notice>}
      <Card title="Google Meet" description="One central Google account organises every ProjectPulse meeting and sends Google's invitations. The person who schedules is recorded in ProjectPulse; the event is not in their own calendar.">
        <p className="mb-2 flex items-center gap-2"><Video size={16} className="text-accent-text" aria-hidden /><Badge dot tone={connected ? "success" : "danger"}>{connected ? "Connected" : status.state === "reconnect_required" ? "Needs reconnecting" : "Not connected"}</Badge></p>
        {status.can_manage ? (
          <>
            <dl className="mb-3">
              <Row label="Account">{status.account_email ?? "—"}</Row>
              <Row label="Connected">{status.connected_at ? fmtDateTime(status.connected_at, zone) : "—"}</Row>
              <Row label="Last success">{status.last_success_at ? fmtDateTime(status.last_success_at, zone) : "—"}</Row>
            </dl>
            {status.last_error && <div className="mb-3"><Notice tone="warning">{status.last_error}</Notice></div>}
            {problems.length > 0 && <div className="mb-3"><Notice tone="danger">The server cannot connect yet: {problems.join(" ")} See docs/google-meet-setup.md.</Notice></div>}
            <div className="flex flex-wrap gap-2">
              {problems.length === 0 && <a className={buttonClass("primary")} href={connect}>{status.state === "disconnected" ? "Connect Google account" : "Reconnect"}</a>}
              {status.state !== "disconnected" && <Button variant="danger" disabled={busy} onClick={() => void disconnect()}>Disconnect</Button>}
            </div>
          </>
        ) : (
          <p className="text-xs text-muted">{connected ? "Meetings can be scheduled." : "Meetings cannot be scheduled at the moment."} The connection covers every workspace, so only the administrator named for this installation can see the account or change it.</p>
        )}
      </Card>
    </div>
  );
}
