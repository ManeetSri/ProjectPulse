import { redirect } from "next/navigation";
import { getMemberships, requireProfile } from "@/lib/data";

export const dynamic = "force-dynamic";

export default async function Home() {
  const profile = await requireProfile();
  const memberships = await getMemberships();
  const target = memberships.find((m) => m.workspace.id === profile.default_workspace_id)
    ?? memberships.find((m) => !m.workspace.archived_at);
  redirect(target ? `/w/${target.workspace.id}/overview` : "/workspaces");
}
