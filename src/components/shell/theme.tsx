"use client";
import { Monitor, Moon, Sun } from "lucide-react";
import { useState } from "react";
import { applyTheme, type Theme } from "@/lib/theme";
import { Menu } from "../menu";
import { Segmented } from "../toolbar";
import { mustAffect, useRun } from "../use-run";
import { useWorkspace } from "../workspace-context";

export const THEMES = [{ value: "light" as const, label: "Light", icon: Sun }, { value: "dark" as const, label: "Dark", icon: Moon }, { value: "system" as const, label: "System", icon: Monitor }];

/** The theme applies at once on this device and is saved to the profile for the others. */
export function useTheme() {
  const ws = useWorkspace();
  const { run } = useRun();
  const [theme, setTheme] = useState<Theme>(ws.profile.theme);
  const [saved, setSaved] = useState(ws.profile.theme);
  if (saved !== ws.profile.theme) { setSaved(ws.profile.theme); setTheme(ws.profile.theme); }
  const choose = (next: Theme) => {
    if (next === theme) return;
    setTheme(next);
    applyTheme(next);
    void run((db) => mustAffect(db.from("profiles").update({ theme: next }).eq("id", ws.userId).select("id"))).then((ok) => {
      if (!ok) { setTheme(ws.profile.theme); applyTheme(ws.profile.theme); }
    });
  };
  return { theme, choose };
}

export function ThemeMenu() {
  const { theme, choose } = useTheme();
  const Icon = THEMES.find((t) => t.value === theme)!.icon;
  return <Menu label={`Theme: ${theme}`} width={160} trigger={<Icon size={16} aria-hidden />} items={THEMES.map((t) => ({ label: t.label, icon: t.icon, selected: theme === t.value, onSelect: () => choose(t.value) }))} />;
}

export function ThemeSegmented() {
  const { theme, choose } = useTheme();
  return <Segmented label="Theme" value={theme} onChange={choose} options={THEMES} />;
}
