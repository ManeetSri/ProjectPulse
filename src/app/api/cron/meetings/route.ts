import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { syncMeetings } from "@/lib/google/service";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const digest = (v: string) => createHash("sha256").update(v).digest();

/** Runs every few minutes: finishes pending Meet links and retries what failed. Same secret as the daily run. */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || !timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`))) {
    return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  }
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  try {
    return NextResponse.json({ ok: true, meetings: (await syncMeetings(admin)) ?? "off" });
  } catch (e) {
    console.error(JSON.stringify({ event: "meeting_sync.cron_failed", message: (e as Error).message.slice(0, 200) }));
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
