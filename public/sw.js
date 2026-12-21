// ForteFamily's service worker: it shows push notifications and opens the
// page one points to. It caches nothing.

// A page of this app for a notification's url: anything that resolves to
// another site opens the home page instead.
function appUrl(url) {
  try {
    const resolved = new URL(typeof url === "string" ? url : "/", self.location.origin);
    if (resolved.origin === self.location.origin) return resolved.href;
  } catch {
    // Not a URL: fall through to the home page.
  }
  return new URL("/", self.location.origin).href;
}

// Open pages come under this worker at once, so a click can move them.
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data ? event.data.json() : {};
  } catch {
    message = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(message.title || "ForteFamily", {
      body: message.body || "",
      icon: "/apple-touch-icon.png",
      data: { url: appUrl(message.url) },
    }),
  );
});

async function openPage(url) {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const same = windows.find((w) => w.url === url);
  if (same) return await same.focus();
  const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
  if (open) {
    try {
      const moved = await open.navigate(url);
      if (moved) return await moved.focus();
    } catch {
      // A page this worker does not control cannot be moved: open a new one.
    }
  }
  return await self.clients.openWindow(url);
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openPage(appUrl(event.notification.data && event.notification.data.url)));
});
