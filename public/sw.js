// Track active open chat view per window client so OS notifications are ONLY
// suppressed when a focused visible client is actively viewing that exact conversation.
const activeSupportViews = new Map();

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("message", (event) => {
  if (
    event.data &&
    event.data.type === "PHOTOCOPY115_SUPPORT_VIEW" &&
    event.source &&
    event.source.id
  ) {
    if (event.data.open) {
      activeSupportViews.set(event.source.id, {
        role: event.data.role === "counter" ? "counter" : "customer",
        conversationId:
          typeof event.data.conversationId === "string"
            ? event.data.conversationId
            : null,
        updatedAt: Date.now(),
      });
    } else {
      activeSupportViews.delete(event.source.id);
    }
  }
});

self.addEventListener("push", (event) => {
  let payload = {
    title: "Photocopy 115",
    body: "Bạn có cập nhật mới về đơn in.",
    url: "/",
    tag: "photocopy115",
    playChime: false,
    kind: "order",
    conversationId: null,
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
          kind: parsed.kind === "support_chat" ? "support_chat" : "order",
          conversationId:
            typeof parsed.conversationId === "string"
              ? parsed.conversationId
              : null,
        };
      }
    } catch {
      const fallbackText = event.data.text();
      if (fallbackText) {
        payload.body = fallbackText;
      }
    }
  }

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clients) => {
        let suppressOsNotification = false;
        const liveIds = new Set();

        for (const client of clients) {
          liveIds.add(client.id);
          try {
            client.postMessage({
              type: "PHOTOCOPY115_PUSH",
              payload,
            });
          } catch {
            // Ignore postMessage failure on closing tab
          }

          if (
            payload.kind === "support_chat" &&
            client.visibilityState === "visible" &&
            client.focused
          ) {
            const view = activeSupportViews.get(client.id);
            if (view && Date.now() - view.updatedAt < 10 * 60 * 1000) {
              const targetRole = payload.url.startsWith("/counter")
                ? "counter"
                : "customer";
              if (
                view.role === targetRole &&
                (!payload.conversationId ||
                  !view.conversationId ||
                  view.conversationId === payload.conversationId)
              ) {
                suppressOsNotification = true;
              }
            }
          }
        }

        // Prune closed client entries
        for (const id of activeSupportViews.keys()) {
          if (!liveIds.has(id)) {
            activeSupportViews.delete(id);
          }
        }

        if (suppressOsNotification) {
          return null;
        }

        return self.registration.showNotification(payload.title, {
          body: payload.body,
          icon: "/icons/icon-192.png",
          badge: "/icons/badge-96.png",
          tag: payload.tag,
          renotify: true,
          data: { url: payload.url },
        });
      })
      .catch(() => {}),
  );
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
            return client
              .navigate(absoluteTarget)
              .then((c) => (c ? c.focus() : null));
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(absoluteTarget);
        }
        return null;
      }),
  );
});
