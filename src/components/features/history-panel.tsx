"use client";
import { useState } from "react";
import type { Activity, Comment, StatusEvent } from "@/lib/types";
import { Segmented } from "../toolbar";
import { ActivityList, Comments, StatusTimeline } from "./discussion";

/** Discussion, activity and status history of one record. */
export function HistoryPanel({ target, comments, mentionable, activity, history, labels }: {
  target: { kind: "task" | "bug"; entityId: string; projectId: string; shared?: boolean }; comments: Comment[]; mentionable: { user_id: string; name: string }[];
  activity?: Activity[]; history: StatusEvent[]; labels: { value: string; label: string }[];
}) {
  const [tab, setTab] = useState<"comments" | "activity" | "history">("comments");
  return (
    <section className="card">
      <header className="border-b border-line px-3 py-2">
        <Segmented label="Discussion and history" value={tab} onChange={setTab} options={[
          { value: "comments", label: "Comments", count: comments.length },
          ...(activity ? [{ value: "activity" as const, label: "Activity", count: activity.length }] : []),
          { value: "history", label: "Status history", count: history.length },
        ]} />
      </header>
      {tab === "comments" ? <Comments target={target} comments={comments} mentionable={mentionable} />
        : tab === "activity" ? <ActivityList items={activity ?? []} showEntity={false} />
        : <StatusTimeline events={history} labels={labels} />}
    </section>
  );
}
