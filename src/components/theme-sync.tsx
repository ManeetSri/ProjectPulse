"use client";
import { useEffect } from "react";
import { applyTheme, storedTheme, type Theme } from "@/lib/theme";

/** Applies the signed-in user's saved theme on this device. */
export function ThemeSync({ theme }: { theme: Theme }) {
  useEffect(() => applyTheme(theme), [theme]);
  return null;
}

/** While the choice is "system", follows the operating system as it changes. */
export function SystemThemeWatcher() {
  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const follow = () => { if (storedTheme() === "system") applyTheme("system"); };
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  }, []);
  return null;
}
