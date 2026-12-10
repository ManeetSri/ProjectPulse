"use client";
import dynamic from "next/dynamic";

/** The Requests board, fetched only when its tab is opened: the other Meetings tabs do not need it. */
export const MeetingRequestList = dynamic(() => import("./meeting-requests").then((m) => m.MeetingRequestList), {
  loading: () => <div className="card skeleton h-40" role="status"><span className="sr-only">Loading…</span></div>,
});
