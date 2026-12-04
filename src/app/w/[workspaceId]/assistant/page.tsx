import { AccessDenied } from "@/components/access-denied";
import { Assistant } from "@/components/features/assistant";
import { PageHeader } from "@/components/ui";
import { getWorkspace } from "@/lib/data";
import { canVisit } from "@/lib/permissions";

export const metadata = { title: "AI assistant" };

export default async function AssistantPage({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<{ project?: string }> }) {
  const { workspaceId } = await params;
  const { project } = await searchParams;
  const ctx = await getWorkspace(workspaceId);
  if (!canVisit(ctx, "assistant")) return <AccessDenied workspaceId={workspaceId} what="the AI assistant" />;
  return (
    <>
      <PageHeader title="AI assistant" description="Drafts and answers from the records you can already see. You decide what is saved." />
      <Assistant projectId={ctx.projects.some((p) => p.id === project) ? project : undefined} />
    </>
  );
}
