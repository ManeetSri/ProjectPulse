"use client";
import clsx from "clsx";
import { ChevronDown, LayoutList } from "lucide-react";
import { Menu } from "./menu";
import { buttonClass } from "./ui";

/** Which way a screen is shown, when there is more than one worth having. */
export function ViewMenu<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  const current = options.find(([v]) => v === value)?.[1] ?? "View";
  return (
    <Menu label={`View: ${current}. Change view`} width={190} triggerClass={clsx(buttonClass(), "!gap-1.5")}
      trigger={<><LayoutList size={14} aria-hidden /><span className="max-sm:sr-only">{current}</span><ChevronDown size={14} className="text-faint" aria-hidden /></>}
      items={options.map(([v, label]) => ({ label, selected: v === value, onSelect: () => onChange(v) }))} />
  );
}
