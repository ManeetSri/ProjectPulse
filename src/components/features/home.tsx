"use client";
/** The parts of Home that react to the person: what to add, getting started and the hidden detail. */
import clsx from "clsx";
import { CheckCircle2, ChevronDown, Circle, X } from "lucide-react";
import dynamic from "next/dynamic";
import { useState, type ReactNode } from "react";
import { useIsClient, useStored } from "@/lib/client-store";
import { useCreate, type CreateKind } from "../shell/create";
import { Button, Card, IconButton } from "../ui";
import { useLookups } from "../workspace-context";

/** Follow-ups can be edited in place; that screen is fetched only when there are some. */
export const FollowUps = dynamic(() => import("./meetings").then((m) => m.ActionItems), { loading: () => <div className="card skeleton h-40" role="status"><span className="sr-only">Loading…</span></div> });

const QUICK: CreateKind[] = ["task", "bug", "meeting", "ask"];

export function QuickActions() {
  const { items, create } = useCreate();
  const quick = QUICK.flatMap((kind) => items.filter((i) => i.kind === kind));
  if (!quick.length) return null;
  return (
    <div className="mb-4 flex flex-wrap gap-2">
      {quick.map((i, n) => <Button key={i.kind} variant={n === 0 ? "primary" : "secondary"} onClick={() => create(i.kind)}><i.icon size={14} aria-hidden />{i.label}</Button>)}
    </div>
  );
}

const ASKS: { kind: CreateKind; title: string; hint: string }[] = [
  { kind: "request", title: "Ask for something", hint: "A change, a new feature or a question" },
  { kind: "bug", title: "Report a problem", hint: "Something is broken or looks wrong" },
];

/** The two things a client comes here to do, large enough to find without looking. */
export function ClientActions() {
  const { items, create } = useCreate();
  const offered = ASKS.flatMap((a) => items.filter((i) => i.kind === a.kind).map((i) => ({ ...a, icon: i.icon })));
  const others = items.filter((i) => i.kind === "meeting" || i.kind === "ask");
  if (!offered.length && !others.length) return null;
  return (
    <div className="mb-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {offered.map((a, n) => (
          <button key={a.kind} type="button" onClick={() => create(a.kind)}
            className={clsx("flex items-center gap-3 rounded-lg border p-4 text-left transition-colors", n === 0 ? "border-accent bg-accent-soft/40 hover:bg-accent-soft/70" : "border-line-strong bg-surface hover:bg-hover")}>
            <span className="grid size-10 shrink-0 place-items-center rounded-md bg-accent-soft text-accent-text"><a.icon size={20} aria-hidden /></span>
            <span className="min-w-0"><span className="block text-base font-semibold">{a.title}</span><span className="block text-xs text-muted">{a.hint}</span></span>
          </button>
        ))}
      </div>
      {others.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{others.map((i) => <Button key={i.kind} small onClick={() => create(i.kind)}><i.icon size={13} aria-hidden />{i.label}</Button>)}</div>}
    </div>
  );
}

export type Step = { kind: CreateKind; label: string; hint: string; done: boolean };

/** Shown to whoever sets a workspace up, until the first steps are taken or it is dismissed. */
export function GettingStarted({ steps }: { steps: Step[] }) {
  const { ws } = useLookups();
  const { items, create } = useCreate();
  const [dismissed, dismiss] = useStored(`pp-start-${ws.workspace.id}`);
  // Only the browser knows whether it was dismissed.
  if (!useIsClient() || dismissed || steps.every((s) => s.done)) return null;
  return (
    <Card className="mb-4" flush title="Get started" actions={<IconButton label="Hide the getting started list" onClick={() => dismiss("hidden")}><X size={14} /></IconButton>}>
      <ol className="divide-y divide-line">
        {steps.map((s) => (
          <li key={s.kind} className="flex items-center gap-3 px-4 py-3">
            {s.done ? <CheckCircle2 size={18} className="shrink-0 text-success" aria-hidden /> : <Circle size={18} className="shrink-0 text-faint" aria-hidden />}
            <div className="min-w-0 flex-1">
              <p className={clsx("text-sm font-medium", s.done && "text-muted line-through")}>{s.label}<span className="sr-only">{s.done ? " (done)" : " (to do)"}</span></p>
              <p className="text-xs text-muted">{s.hint}</p>
            </div>
            {!s.done && items.some((i) => i.kind === s.kind) && <Button small onClick={() => create(s.kind)}>Start</Button>}
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** Figures, charts and filters, kept out of the way until asked for. The choice is remembered. */
export function MoreDetail({ open: asked, children }: { open: boolean; children: ReactNode }) {
  const [stored, store] = useStored("pp-home-detail");
  const [chosen, choose] = useState<boolean | null>(null);
  const open = chosen ?? (asked || stored === "open");
  return (
    <section className="mt-6 border-t border-line pt-3">
      <button type="button" aria-expanded={open} onClick={() => { choose(!open); store(open ? "closed" : "open"); }} className="flex items-center gap-2 text-sm font-semibold hover:text-accent-text pointer-coarse:min-h-11">
        <ChevronDown size={16} className={clsx("transition-transform", !open && "-rotate-90")} aria-hidden />
        More detail<span className="text-xs font-normal text-muted">figures, charts and filters</span>
      </button>
      {open && <div className="mt-3">{children}</div>}
    </section>
  );
}
