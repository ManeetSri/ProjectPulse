import { NextResponse, type NextRequest } from "next/server";
import { AIError } from "@/lib/ai/errors";
import { aiConfig, aiProvider } from "@/lib/ai/server";
import { isUuid } from "@/lib/ids";
import { createLimiter } from "@/lib/rate-limit";
import { sameOrigin } from "@/lib/same-origin";
import { createClient } from "@/lib/supabase/server";

const perPerson = createLimiter(5, 60_000);

/** Asks the provider about the configured model without generating anything. For AI managers. */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const body = (await request.json().catch(() => null)) as { workspaceId?: unknown } | null;
  const workspace = typeof body?.workspaceId === "string" && isUuid(body.workspaceId) ? body.workspaceId : null;
  const db = await createClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const access = workspace ? await db.rpc("my_access", { p_workspace: workspace }) : null;
  if (!(access?.data as { permissions?: string[] } | null)?.permissions?.includes("ai.manage")) return NextResponse.json({ error: "Only a workspace owner or admin can check this" }, { status: 403 });
  if (!perPerson(auth.user.id)) return NextResponse.json({ ok: false, error: "Wait a minute before checking again." }, { status: 429 });
  const provider = aiProvider();
  if (!provider) return NextResponse.json({ ok: false, error: aiConfig().problem });
  try {
    await provider.check();
    return NextResponse.json({ ok: true, model: provider.model });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof AIError ? e.message : "The provider could not be reached." });
  }
}
