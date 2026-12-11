// Deccan Filings CRM service worker: shows staff alerts while the CRM is
// closed (web push). Sent by src/lib/notifications/push.ts. Push only: it
// does not cache pages. docs/notifications.md.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      // A CRM tab is in front: it already chimed and showed the alert.
      if (windows.some((w) => w.focused && w.visibilityState === "visible")) return;

      await self.registration.showNotification(data.title || "Deccan Filings CRM", {
        body: data.body || "",
        icon: "/branding/deccan-filings-icon-128.png",
        badge: "/branding/deccan-filings-icon-64.png",
        tag: data.tag || undefined,
        renotify: !!data.tag,
        silent: !!data.silent,
        data: { link: data.link || "/dashboard" },
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const link = (event.notification.data && event.notification.data.link) || "/dashboard";
  // Only ever open pages of the CRM itself.
  const url = new URL(link.startsWith("/") && !link.startsWith("//") ? link : "/dashboard", self.location.origin).href;

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const tab = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (tab) {
        await tab.focus();
        if ("navigate" in tab) await tab.navigate(url).catch(() => undefined);
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
