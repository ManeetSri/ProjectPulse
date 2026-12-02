import { NextResponse } from "next/server";
import { dispatchPush, pushServerConfigured } from "@/lib/push-server";
import { getUser } from "@/lib/supabase/server";

/**
 * Delivers notifications the database has just created as web push. Any signed-in user may
 * trigger delivery; nothing about other users is returned.
 */
export async function POST() {
  if (!(await getUser())) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  if (!pushServerConfigured()) return NextResponse.json({ enabled: false });
  try {
    await dispatchPush();
    return NextResponse.json({ enabled: true });
  } catch (e) {
    console.error("push dispatch failed", e);
    return NextResponse.json({ error: "Push delivery failed" }, { status: 502 });
  }
}
