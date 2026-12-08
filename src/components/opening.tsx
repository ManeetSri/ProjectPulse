"use client";
import { Loader2 } from "lucide-react";

/** Shown for the moment it takes to fetch a form or search that was just asked for. */
export const Opening = () => (
  <div className="fixed inset-0 z-50 grid place-items-center bg-black/20" role="status">
    <Loader2 size={22} className="animate-spin text-accent-text" aria-hidden /><span className="sr-only">Opening…</span>
  </div>
);
