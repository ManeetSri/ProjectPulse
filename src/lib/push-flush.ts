let timer: ReturnType<typeof setTimeout> | undefined;

/** Asks the server to deliver freshly created notifications as web push (no-op if Firebase is not set up). */
export function flushPush() {
  if (!process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID) return;
  clearTimeout(timer);
  timer = setTimeout(() => void fetch("/api/push/dispatch", { method: "POST" }).catch(() => {}), 800);
}
