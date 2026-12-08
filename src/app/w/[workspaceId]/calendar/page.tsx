import { redirect } from "next/navigation";
import { movedTo, type Query } from "@/lib/routes";

/** The calendar is a view of Meetings now. */
export default async function Calendar({ params, searchParams }: { params: Promise<{ workspaceId: string }>; searchParams: Promise<Query> }) {
  const { workspaceId } = await params;
  redirect(`/w/${workspaceId}/${movedTo("calendar", await searchParams)}`);
}
