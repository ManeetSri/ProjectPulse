/*
 * Web push for Firebase Cloud Messaging. Messages are data-only, so this worker is the only thing
 * that displays them; the Firebase SDK is not needed here and nothing is loaded from other sites.
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

/** Only ever a path on this site. */
const safePath = (link) => (typeof link === "string" && link.startsWith("/") && !link.startsWith("//") && !link.includes("\\") ? link : "/");
const windows = () => self.clients.matchAll({ type: "window", includeUncontrolled: true });

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data?.json()?.data ?? {};
  } catch {
    /* ignore malformed payloads */
  }
  const message = { id: data.id, title: data.title || "ProjectPulse", body: data.body || "", link: safePath(data.link) };
  event.waitUntil(
    windows().then((list) => {
      // Someone looking at the app gets a message inside it instead of a system notification.
      const front = list.filter((c) => c.focused && c.visibilityState === "visible");
      if (front.length) return front.forEach((c) => c.postMessage({ type: "pp-push", ...message }));
      return self.registration.showNotification(message.title, {
        body: message.body,
        // The same notification delivered twice replaces itself.
        tag: message.id,
        icon: "/icons/icon-192.png",
        badge: "/icons/badge.png",
        data: { link: message.link },
      });
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(safePath(event.notification.data?.link), self.location.origin).href;
  event.waitUntil(
    windows().then(async (list) => {
      const open = list.find((c) => new URL(c.url).origin === self.location.origin);
      if (open) {
        try {
          await open.focus();
          if (open.url !== url) await open.navigate(url);
          return;
        } catch {
          /* a window this worker does not control cannot be navigated */
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
