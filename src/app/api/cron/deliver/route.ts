import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { runDeliveries } from "@/lib/deliveries";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const digest = (v: string) => createHash("sha256").update(v).digest();

/**
 * Daily run (netlify/functions on Netlify, vercel.json on Vercel): creates due reminders, then
 * delivers anything waiting, including retries. The caller sends CRON_SECRET as a bearer token.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || !timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`))) {
    return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  }
  const admin = createAdminClient();
  if (!admin) return NextResponse.json({ error: "SUPABASE_SECRET_KEY is not set" }, { status: 503 });
  const reminders = await admin.rpc("run_reminders");
  const result = await runDeliveries();
  const ok = !reminders.error && result.push !== "failed" && result.email !== "failed" && result.meetings !== "failed";
  return NextResponse.json({ ok, reminders: reminders.error ? "failed" : "created", ...result }, { status: ok ? 200 : 500 });
}
