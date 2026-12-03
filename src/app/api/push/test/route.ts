import { NextResponse, type NextRequest } from "next/server";
import { toMessage } from "@/lib/push-plan";
import { firebaseReady, sendMessages } from "@/lib/push-server";
import { sameOrigin } from "@/lib/same-origin";
import { createClient } from "@/lib/supabase/server";

/** Sends a fixed test message to the caller's own devices. Nothing in the request chooses content or recipient. */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const db = await createClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  if (!firebaseReady()) return NextResponse.json({ error: "Sending is not configured on the server" }, { status: 503 });
  // Row level security returns only this person's registrations.
  const { data: devices, error } = await db.from("push_tokens").select("token");
  if (error) return NextResponse.json({ error: "Could not read your devices" }, { status: 500 });
  if (!devices.length) return NextResponse.json({ error: "No device is registered yet" }, { status: 409 });
  try {
    const { sent, failed, dead } = await sendMessages(devices.map((d) => toMessage(d.token, {
      id: `test-${Date.now()}`, title: "ProjectPulse test notification", body: "Push is working on this device.", link: "/",
    })));
    if (dead.length) await db.from("push_tokens").delete().in("token", dead);
    return NextResponse.json({ sent, failed, removed: dead.length });
  } catch (e) {
    console.error(JSON.stringify({ event: "push.test_failed", code: (e as { code?: string }).code ?? "unknown" }));
    return NextResponse.json({ error: "Firebase refused the request. Check the server credentials." }, { status: 502 });
  }
}
