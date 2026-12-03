import { NextResponse, type NextRequest } from "next/server";
import { emailConfig } from "@/lib/email/service";
import { parseDeliveryEvent, webhookAuthorised } from "@/lib/email/webhook";
import { createAdminClient } from "@/lib/supabase/admin";

const MAX_BYTES = 256 * 1024;

/** Receives Brevo delivery events. There is no session here: the shared secret is the only credential. */
export async function POST(request: NextRequest) {
  const { webhookToken } = emailConfig();
  const admin = createAdminClient();
  if (!webhookToken || !admin) return NextResponse.json({ error: "Delivery tracking is not configured" }, { status: 503 });
  if (!webhookAuthorised(request.headers, webhookToken)) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  const raw = await request.text();
  if (raw.length > MAX_BYTES) return NextResponse.json({ error: "Too large" }, { status: 413 });
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: "Invalid body" }, { status: 400 }); }
  const outcomes: Record<string, number> = {};
  for (const item of (Array.isArray(body) ? body : [body]).slice(0, 500)) {
    const event = parseDeliveryEvent(item);
    const result = event
      ? await admin.rpc("record_email_event", { p_event_id: event.id, p_provider_id: event.providerId, p_status: event.status, p_suppress: event.suppress, p_reason: event.reason })
      : { data: "ignored", error: null };
    // A server error makes Brevo deliver the event again; applying it twice changes nothing.
    if (result.error) {
      console.error(JSON.stringify({ event: "email.webhook_failed", message: result.error.message.slice(0, 200) }));
      return NextResponse.json({ error: "Could not record the event" }, { status: 500 });
    }
    outcomes[String(result.data)] = (outcomes[String(result.data)] ?? 0) + 1;
  }
  console.info(JSON.stringify({ event: "email.webhook", outcomes }));
  return NextResponse.json({ ok: true, outcomes });
}
