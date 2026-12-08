"use client";
/** The chart library is large, so it is fetched only when a chart is actually on screen. */
import dynamic from "next/dynamic";
import type { ComponentProps } from "react";
import type { Chart as Plot } from "./chart-plot";

export type { Series } from "./chart-plot";

export const Chart = dynamic<ComponentProps<typeof Plot>>(() => import("./chart-plot").then((m) => m.Chart), {
  ssr: false,
  loading: () => <div className="card skeleton h-72" role="status"><span className="sr-only">Loading chart…</span></div>,
});
