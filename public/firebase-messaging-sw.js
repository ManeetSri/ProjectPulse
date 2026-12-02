/* Displays web push messages sent through Firebase Cloud Messaging (data-only payloads). */
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data?.json()?.data ?? {};
  } catch {
    /* ignore malformed payloads */
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "ProjectPulse", {
      body: data.body || "",
      tag: data.id,
      data: { link: data.link || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const link = event.notification.data?.link || "/";
  // Only ever open pages of this site.
  const url = new URL(link.startsWith("/") && !link.startsWith("//") ? link : "/", self.location.origin).href;
  event.waitUntil(self.clients.openWindow(url));
});
