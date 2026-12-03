"use client";
import { useEffect, useState } from "react";
import { timeAgo } from "@/lib/format";

/**
 * "5m ago" depends on the clock, so the server's wording can differ from the browser's.
 * The difference is expected here; the browser's value replaces it after load.
 */
export function TimeAgo({ value, title }: { value: string; title?: string }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return <time key={mounted ? "browser" : "server"} dateTime={value} title={title} suppressHydrationWarning>{timeAgo(value)}</time>;
}
