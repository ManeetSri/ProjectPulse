import { NextResponse, type NextRequest } from "next/server";
import { removeQueuedFiles } from "@/lib/cleanup-server";
import { isUuid } from "@/lib/ids";
import { sameOrigin } from "@/lib/same-origin";
import { getUser } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { workspaceId?: string } | null;
  if (!sameOrigin(request) || !(await getUser()) || !isUuid(body?.workspaceId)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  try {
    return NextResponse.json(await removeQueuedFiles(body!.workspaceId!));
  } catch (e) {
    console.error("storage cleanup failed", e);
    return NextResponse.json({ error: "File cleanup failed" }, { status: 500 });
  }
}
