self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let payload = {
    title: "Photocopy 115",
    body: "Bạn có cập nhật mới về đơn in.",
    url: "/",
    tag: "photocopy115",
    playChime: false,
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") {
        payload = {
          title:
            typeof parsed.title === "string" && parsed.title
              ? parsed.title
              : payload.title,
          body: typeof parsed.body === "string" ? parsed.body : "",
          url: typeof parsed.url === "string" && parsed.url ? parsed.url : "/",
          tag:
            typeof parsed.tag === "string" && parsed.tag
              ? parsed.tag
              : "photocopy115",
          playChime: Boolean(parsed.playChime),
        };
      }
    } catch {
      const fallbackText = event.data.text();
      if (fallbackText) {
        payload.body = fallbackText;
      }
    }
  }

  const notifyPromise = self.registration.showNotification(payload.title, {
    body: payload.body,
    icon: "/icons/icon-192.png",
    badge: "/icons/badge-96.png",
    tag: payload.tag,
    renotify: true,
    data: { url: payload.url },
  });

  const broadcastPromise = self.clients
    .matchAll({ type: "window", includeUncontrolled: true })
    .then((clients) => {
      for (const client of clients) {
        client.postMessage({
          type: "PHOTOCOPY115_PUSH",
          payload,
        });
      }
    })
    .catch(() => {});

  event.waitUntil(Promise.all([notifyPromise, broadcastPromise]));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification.data && event.notification.data.url) || "/";

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clients) => {
        const absoluteTarget = new URL(targetUrl, self.location.origin).href;
        for (const client of clients) {
          if (client.url === absoluteTarget && "focus" in client) {
            return client.focus();
          }
        }
        for (const client of clients) {
          if (
            client.url.startsWith(self.location.origin) &&
            "navigate" in client &&
            "focus" in client
          ) {
            return client.navigate(absoluteTarget).then((c) => (c ? c.focus() : null));
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(absoluteTarget);
        }
        return null;
      }),
  );
});
