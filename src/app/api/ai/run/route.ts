import { NextResponse, type NextRequest } from "next/server";
import { AI_HTTP, AIError } from "@/lib/ai/errors";
import { isFeature } from "@/lib/ai/features";
import { aiConfig, aiProvider } from "@/lib/ai/server";
import { runAI } from "@/lib/ai/service";
import { isUuid } from "@/lib/ids";
import { createLimiter } from "@/lib/rate-limit";
import { sameOrigin } from "@/lib/same-origin";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 60;
const perPerson = createLimiter(8, 60_000);

const fail = (error: AIError) => NextResponse.json({ code: error.code, error: error.message }, { status: AI_HTTP[error.code] ?? 400 });
const id = (v: unknown) => (typeof v === "string" && isUuid(v) ? v : undefined);

/** Asks the provider for a suggestion. It saves nothing to the workspace. */
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Not allowed" }, { status: 403 });
  const raw = await request.text();
  if (raw.length > 30_000) return fail(new AIError("too_large"));
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw) as Record<string, unknown>; } catch { return NextResponse.json({ error: "Invalid request" }, { status: 400 }); }
  const feature = typeof body.feature === "string" && isFeature(body.feature) ? body.feature : null;
  if (!feature) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const db = await createClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  if (!perPerson(auth.user.id)) return fail(new AIError("rate_limited"));
  const admin = createAdminClient();
  const config = aiConfig();
  if (!admin || !config.ready) return fail(new AIError("not_configured"));
  const ids = (body.ids ?? {}) as Record<string, unknown>;
  const input = Object.fromEntries(Object.entries((body.input ?? {}) as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string").slice(0, 6));
  try {
    return NextResponse.json(await runAI(db, admin, aiProvider(), config, {
      feature, userId: auth.user.id, workspaceId: id(body.workspaceId) ?? null, projectId: id(body.projectId) ?? null, input, accepted: body.accepted === true,
      ids: { requirementId: id(ids.requirementId), taskId: id(ids.taskId), bugId: id(ids.bugId), meetingId: id(ids.meetingId) },
    }));
  } catch (e) {
    if (e instanceof AIError) return fail(e);
    console.error(JSON.stringify({ event: "ai.failed", feature, message: (e as Error).message.slice(0, 200) }));
    return NextResponse.json({ code: "unavailable", error: "The request could not be completed. You can carry on without AI." }, { status: 500 });
  }
}
