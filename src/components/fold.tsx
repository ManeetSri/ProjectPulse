"use client";
import clsx from "clsx";
import { ChevronDown } from "lucide-react";
import { useState, type ReactNode } from "react";
import { buttonClass } from "./ui";

/** On a phone, a block of choices stays behind one button so the results are not pushed away. */
export function FoldOnPhone({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={clsx(buttonClass(), "mb-3 w-full !justify-between sm:hidden")}>
        <span className="min-w-0 truncate">{label}</span><ChevronDown size={16} className={clsx("shrink-0 text-faint transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      <div className={clsx(!open && "max-sm:hidden")}>{children}</div>
    </>
  );
}
