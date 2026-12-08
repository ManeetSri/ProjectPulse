"use client";
import { CircleHelp } from "lucide-react";
import { TERMS, type Term } from "@/lib/glossary";
import { Popover } from "./menu";

/** A "?" beside a word that needs explaining once. */
export function Explain({ term }: { term: Term }) {
  const { word, means } = TERMS[term];
  return (
    <Popover label={`What is a ${word.toLowerCase()}?`} width={260} align="start" triggerClass="ml-1.5 inline-grid size-6 place-items-center rounded-full align-middle text-faint hover:bg-hover hover:text-ink"
      trigger={<CircleHelp size={15} aria-hidden />}>
      {() => <p className="p-3 text-[13px] font-normal text-muted"><strong className="text-ink">{word}.</strong> {means}</p>}
    </Popover>
  );
}
