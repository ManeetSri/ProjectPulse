"use client";
import { useEffect } from "react";
import { applyTheme, type Theme } from "@/lib/theme";

/** Applies the signed-in user's saved theme on this device. */
export function ThemeSync({ theme }: { theme: Theme }) {
  useEffect(() => applyTheme(theme), [theme]);
  return null;
}
