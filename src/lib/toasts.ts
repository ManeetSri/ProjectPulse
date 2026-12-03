export type ToastKind = "success" | "error" | "warning" | "info" | "loading";
export type ToastAction = { label: string; run: () => void };
export type Toast = { id: number; kind: ToastKind; message: string; action?: ToastAction; /** Raised when the same message arrives again, which restarts its timer. */ round: number };

/** Milliseconds before a message leaves on its own. Errors and work in progress stay. */
export const DURATION: Record<ToastKind, number | null> = { success: 4000, info: 5000, warning: 9000, error: null, loading: null };
const LIMIT = 4;

export function addToast(list: Toast[], next: Omit<Toast, "round">): Toast[] {
  const twin = next.kind !== "loading" && list.find((t) => t.kind === next.kind && t.message === next.message);
  if (twin) return list.map((t) => (t === twin ? { ...t, action: next.action ?? t.action, round: t.round + 1 } : t));
  return trim([...list, { ...next, round: 0 }]);
}

/** Turns one message into another in place, for work that has finished. */
export const updateToast = (list: Toast[], id: number, change: Pick<Toast, "kind" | "message" | "action">) =>
  list.map((t) => (t.id === id ? { ...t, ...change, round: t.round + 1 } : t));

/** Keeps the stack short, giving up passing messages before errors and unfinished work. */
function trim(list: Toast[]) {
  while (list.length > LIMIT) {
    const passing = list.findIndex((t, i) => i < list.length - 1 && DURATION[t.kind] !== null);
    list = list.filter((_, i) => i !== Math.max(passing, 0));
  }
  return list;
}
