import { redirect } from "next/navigation";
import { getMemberships, requireProfile } from "@/lib/data";

export const dynamic = "force-dynamic";

export default async function Home() {
  const [profile, memberships] = await Promise.all([requireProfile(), getMemberships()]);
  // An explicit default wins, otherwise the workspace used last. Both are re-checked against current membership.
  const usable = (id: string | null) => memberships.find((m) => m.workspace.id === id);
  const target = usable(profile.default_workspace_id) ?? usable(profile.last_workspace_id) ?? memberships.find((m) => !m.workspace.archived_at);
  redirect(target ? `/w/${target.workspace.id}/overview` : "/workspaces");
}
