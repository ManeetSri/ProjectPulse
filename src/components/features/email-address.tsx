"use client";
import { MailCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useFeedback } from "../feedback";
import { Button, Card, Notice, textLink } from "../ui";
import Link from "next/link";
import { useLookups } from "../workspace-context";

export type EmailAddressStatus = { email: string; blocked: string | null; verification_sent_at: string | null };

const EXPLAIN: Record<string, string> = {
  unverified: "Nobody has confirmed that mail to this address reaches you, so notification email is not sent to it.",
  undeliverable: "The mail server refused this address, so notification email is no longer sent to it.",
  invalid: "This address cannot receive mail. Notifications still appear here in ProjectPulse.",
  no_address: "Your account has no email address. Notifications still appear here in ProjectPulse.",
};

/** Whether notification email can reach the viewer, and how to fix it. The account works either way. */
export function EmailAddressCard({ status }: { status: EmailAddressStatus }) {
  const { ws } = useLookups();
  const { toast } = useFeedback();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      const response = await fetch("/api/email/verify", { method: "POST" });
      const body = (await response.json()) as { sent?: boolean; verified?: boolean; error?: string };
      if (body.sent) toast("Check your inbox for the confirmation link");
      else if (body.verified) toast("Your address is already confirmed");
      else toast(body.error ?? "The link could not be sent", "error");
    } catch {
      toast("Could not reach the server. Check your connection.", "error");
    }
    setBusy(false);
    router.refresh();
  };
  const fixable = status.blocked === "unverified" || status.blocked === "undeliverable";
  return (
    <Card title="Email address">
      <p className="mb-2 text-[13px] font-medium break-all">{status.email || "None"}</p>
      {!status.blocked ? <p className="flex items-center gap-1.5 text-xs text-muted"><MailCheck size={14} className="text-success" aria-hidden />Notification email can be sent here.</p> : (
        <>
          <Notice tone="warning">{EXPLAIN[status.blocked] ?? "Notification email is not sent to this address."}</Notice>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            {fixable && <Button variant="primary" small disabled={busy} onClick={() => void send()}>{busy ? "Sending…" : "Send confirmation link"}</Button>}
            <Link className={textLink} href={`/w/${ws.workspace.id}/settings?tab=security`}>Change sign-in address</Link>
          </div>
        </>
      )}
    </Card>
  );
}
