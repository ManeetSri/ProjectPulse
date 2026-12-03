"use client";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useOptimistic, useTransition, type ReactNode } from "react";
import { applyChanges, applyToOne, type Change } from "@/lib/overlay";

type Apply = (change: Change | Change[]) => void;
type Live = {
  changes: readonly Change[];
  /**
   * Runs a write while showing `first` straight away. Whatever happens, server data is read
   * again afterwards; the temporary changes disappear in the same render that brings it in.
   */
  mutate: (work: (apply: Apply) => Promise<unknown>, first?: Change | Change[]) => Promise<void>;
};

const NONE: Change[] = [];
const Ctx = createContext<Live | null>(null);

/** How long a tab may stay hidden before it re-reads on return, so other people's changes appear. */
const STALE_AFTER = 30_000;

export function LiveProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [changes, add] = useOptimistic<Change[], Change[]>(NONE, (list, more) => [...list, ...more]);
  const [updating, startTransition] = useTransition();

  const mutate = useCallback<Live["mutate"]>((work, first) => new Promise<void>((resolve, reject) => {
    startTransition(async () => {
      if (first) add([first].flat());
      try {
        await work((change) => startTransition(() => add([change].flat())));
        resolve();
      } catch (e) {
        reject(e);
      } finally {
        startTransition(() => router.refresh());
      }
    });
  }), [add, router]);

  useEffect(() => {
    let hiddenAt = 0;
    const changed = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > STALE_AFTER) startTransition(() => router.refresh());
    };
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, [router]);

  const value = useMemo(() => ({ changes, mutate }), [changes, mutate]);
  return (
    <Ctx.Provider value={value}>
      {/* Background work shows as a thin bar, never as a screen that blocks what the person is doing. */}
      {updating && <div className="progress-bar" role="progressbar" aria-label="Updating" />}
      {children}
    </Ctx.Provider>
  );
}

export function useMutate() {
  const live = useContext(Ctx);
  if (!live) throw new Error("LiveProvider is missing");
  return live.mutate;
}

/** A server-provided list with the viewer's own unconfirmed changes laid over it. */
export function useLive<T>(table: string, rows: T[], accept?: (row: T) => boolean, idOf?: (row: T) => string): T[] {
  const changes = useContext(Ctx)?.changes ?? NONE;
  // The callbacks only matter while there are changes, which are always recomputed afresh.
  return changes.length ? applyChanges(rows, changes, table, { accept, idOf }) : rows;
}

export function useLiveOne<T extends { id: string }>(table: string, row: T): T {
  const changes = useContext(Ctx)?.changes ?? NONE;
  return (changes.length && applyToOne(row, changes, table)) || row;
}
