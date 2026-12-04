"use client";
/** Draws a proposal from its block description: editable when it can be applied, readable when not. */
import { useId } from "react";
import type { Block, Proposal } from "@/lib/ai/features";

type Item = Record<string, string>;
export type Excluded = Record<string, Set<number>>;
const rowsFor = (kind: string) => (kind === "markdown" ? 14 : kind === "list" ? 4 : 3);
const label = "mb-1 block text-xs font-medium";

function Field({ block, value, onChange }: { block: Block; value: unknown; onChange: (v: unknown) => void }) {
  const id = useId();
  if (block.kind === "items") return null;
  return (
    <div>
      <label htmlFor={id} className={label}>{block.label}{block.kind === "list" && <span className="font-normal text-faint"> · one per line</span>}</label>
      {block.kind === "choice" ? (
        <select id={id} className="control" value={String(value)} onChange={(e) => onChange(e.target.value)}>{block.choices.map((c) => <option key={c} value={c}>{c.replace(/_/g, " ")}</option>)}</select>
      ) : block.kind === "text" ? (
        <input id={id} className="control" value={String(value)} onChange={(e) => onChange(e.target.value)} />
      ) : block.kind === "list" ? (
        <textarea id={id} className="control" rows={rowsFor("list")} value={(value as string[]).join("\n")} onChange={(e) => onChange(e.target.value.split("\n"))} />
      ) : (
        <textarea id={id} className="control" rows={rowsFor(block.kind)} value={String(value)} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  );
}

function Items({ block, value, excluded, onChange, onToggle, describe }: {
  block: Extract<Block, { kind: "items" }>; value: Item[]; excluded: Set<number>; onChange: (v: Item[]) => void; onToggle: (i: number) => void;
  describe?: (item: Item) => string;
}) {
  if (!value.length) return null;
  return (
    <fieldset>
      <legend className={label}>{block.label} <span className="font-normal text-faint">· {value.length - excluded.size} of {value.length} selected</span></legend>
      <ul className="divide-y divide-line rounded-md border border-line">
        {value.map((item, i) => {
          const name = describe?.(item) ?? item[block.item[0].key] ?? `Item ${i + 1}`;
          return (
            <li key={i} className="flex items-start gap-2 px-3 py-2">
              <input type="checkbox" className="check mt-1" aria-label={`Include ${name}`} checked={!excluded.has(i)} onChange={() => onToggle(i)} />
              <details className="min-w-0 flex-1">
                <summary className="cursor-pointer text-[13px] break-words">{name || <span className="text-faint">Untitled</span>}</summary>
                <div className="space-y-2.5 pt-2.5 pb-1">
                  {block.item.map((b) => <Field key={b.key} block={b} value={item[b.key] ?? ""} onChange={(v) => onChange(value.map((x, j) => (j === i ? { ...x, [b.key]: v as string } : x)))} />)}
                </div>
              </details>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

export function ReviewEditor({ blocks, value, excluded, onChange, onExclude, describe }: {
  blocks: readonly Block[]; value: Proposal; excluded: Excluded; onChange: (v: Proposal) => void; onExclude: (e: Excluded) => void; describe?: (key: string, item: Item) => string;
}) {
  return (
    <div className="space-y-3.5">
      {blocks.map((b) => b.kind === "items" ? (
        <Items key={b.key} block={b} value={value[b.key] as Item[]} excluded={excluded[b.key] ?? new Set()} describe={describe ? (item) => describe(b.key, item) : undefined}
          onChange={(v) => onChange({ ...value, [b.key]: v })}
          onToggle={(i) => { const next = new Set(excluded[b.key]); if (!next.delete(i)) next.add(i); onExclude({ ...excluded, [b.key]: next }); }} />
      ) : <Field key={b.key} block={b} value={value[b.key]} onChange={(v) => onChange({ ...value, [b.key]: v })} />)}
    </div>
  );
}

export function ReadOnly({ blocks, value }: { blocks: readonly Block[]; value: Proposal }) {
  return (
    <div className="space-y-3.5 text-[13px]">
      {blocks.map((b) => {
        const v = value[b.key];
        if (Array.isArray(v) ? !v.length : !v) return null;
        return (
          <section key={b.key}>
            <h3 className="mb-1 text-xs font-semibold text-muted">{b.label}</h3>
            {b.kind === "list" ? <ul className="list-disc space-y-1 pl-5">{(v as string[]).map((line, i) => <li key={i} className="break-words">{line}</li>)}</ul>
              : b.kind === "items" ? <ul className="list-disc space-y-1 pl-5">{(v as Item[]).map((item, i) => <li key={i} className="break-words">{Object.values(item).filter(Boolean).join(" — ")}</li>)}</ul>
              : <p className="break-words whitespace-pre-wrap">{String(v)}</p>}
          </section>
        );
      })}
    </div>
  );
}

/** The proposal as the person left it: unticked items and empty lines removed. */
export const reviewed = (blocks: readonly Block[], value: Proposal, excluded: Excluded): Proposal =>
  Object.fromEntries(blocks.map((b) => [b.key, b.kind === "items" ? (value[b.key] as Item[]).filter((_, i) => !excluded[b.key]?.has(i))
    : b.kind === "list" ? (value[b.key] as string[]).map((l) => l.trim()).filter(Boolean) : value[b.key]]));

export function asText(blocks: readonly Block[], value: Proposal): string {
  return blocks.map((b) => {
    const v = value[b.key];
    if (Array.isArray(v) ? !v.length : !v) return "";
    const body = Array.isArray(v) ? v.map((x) => `- ${typeof x === "string" ? x : Object.values(x as Item).filter(Boolean).join(" — ")}`).join("\n") : String(v);
    return `${b.label}\n${body}`;
  }).filter(Boolean).join("\n\n");
}
