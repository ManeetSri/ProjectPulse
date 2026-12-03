let timer: ReturnType<typeof setTimeout> | undefined;

/** Asks the server to deliver freshly created notifications (a no-op if neither email nor push is set up). */
export function flushDeliveries() {
  clearTimeout(timer);
  timer = setTimeout(() => void fetch("/api/notifications/dispatch", { method: "POST" }).catch(() => {}), 800);
}
