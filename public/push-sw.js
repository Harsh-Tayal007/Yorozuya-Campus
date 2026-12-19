// Imported by the generated service worker at /sw.js. It owns activation and caching.
// ── Push received ─────────────────────────────────────────────────────────────
self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data?.json() ?? {}; }
  catch { data = { title: "Unizuya", body: event.data?.text() ?? "" }; }

  const {
    title = "Unizuya",
    body  = "",
    url   = "/dashboard",
    icon  = "/pwa-192.png",
    badge = "/favicon-96x96.png",
    tag   = "unizuya-notif",
    type,
  } = data;

  // Changelog notifications get a dedicated tag so they don't
  // collapse with regular activity notifications
  const notifTag = type === "changelog" ? "unizuya-changelog" : tag;

  event.waitUntil(
    self.registration.showNotification(title, {
      body, icon, badge,
      tag:                notifTag,
      renotify:           true,
      requireInteraction: false,
      data:               { url },
      actions: [
        { action: "open",    title: "View" },
        { action: "dismiss", title: "Dismiss" },
      ],
    })
  );
});

// ── Notification clicked ──────────────────────────────────────────────────────
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  if (event.action === "dismiss") return;

  const fallback = new URL("/dashboard", self.location.origin);
  let target = fallback;
  try {
    const url = new URL(event.notification.data?.url || "/dashboard", self.location.origin);
    if (url.origin === self.location.origin && url.protocol === self.location.protocol) target = url;
  } catch { /* Malformed links open the dashboard. */ }

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      const existing = clients.find(client => client.url === target.href);
      // Do not replace an unrelated tab that may have unsaved work.
      return existing ? existing.focus() : self.clients.openWindow(target.href);
    }),
  );
});
