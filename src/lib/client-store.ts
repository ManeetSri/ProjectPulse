"use client";
/** Reading browser-only values during render, without a second pass that sets state from an effect. */
import { useCallback, useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
/** Used when the browser refuses storage (private browsing), so a choice still lasts for the page. */
const memory = new Map<string, string>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => { listeners.delete(listener); window.removeEventListener("storage", listener); };
}
const read = (key: string) => { try { return localStorage.getItem(key) ?? memory.get(key) ?? null; } catch { return memory.get(key) ?? null; } };

/** One localStorage entry. Null on the server and until something has been saved. */
export function useStored(key: string): [string | null, (value: string) => void] {
  const value = useSyncExternalStore(subscribe, () => read(key), () => null);
  const set = useCallback((next: string) => {
    memory.set(key, next);
    try { localStorage.setItem(key, next); } catch { /* kept in memory only */ }
    for (const listener of listeners) listener();
  }, [key]);
  return [value, set];
}

const never = () => () => {};
/** False while rendering on the server and during hydration, true afterwards. */
export const useIsClient = () => useSyncExternalStore(never, () => true, () => false);
