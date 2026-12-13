export type PushScope = "order" | "account" | "counter";

const PUSH_TARGETS_STORAGE_KEY = "photocopy115:push-targets:v1";

export function isWebPushSupported(): boolean {
  if (typeof window === "undefined") return false;
  return (
    "Notification" in window &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    window.isSecureContext
  );
}

export function isIosNeedsHomeScreen(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return false;
  }
  const ua = navigator.userAgent;
  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!isIos) return false;

  const isStandalone =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return !isStandalone;
}

export function buildPushTargetKey(scope: PushScope, orderId?: string): string {
  if (scope === "counter") return "counter";
  if (scope === "account") return "account";
  return `order:${orderId ?? ""}`;
}

export function loadStoredPushTarget(targetKey: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(PUSH_TARGETS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const val = parsed?.[targetKey];
    return typeof val === "string" && val.length > 0 ? val : null;
  } catch {
    return null;
  }
}

export function saveStoredPushTarget(
  targetKey: string,
  endpoint: string | null,
): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(PUSH_TARGETS_STORAGE_KEY);
    const current: Record<string, string> =
      raw && !Array.isArray(JSON.parse(raw)) ? JSON.parse(raw) : {};
    if (endpoint) {
      current[targetKey] = endpoint;
    } else {
      delete current[targetKey];
    }
    window.localStorage.setItem(
      PUSH_TARGETS_STORAGE_KEY,
      JSON.stringify(current),
    );
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function getReadyRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (!existing) {
    await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  }
  return navigator.serviceWorker.ready;
}

export async function getBrowserPushEndpoint(): Promise<string | null> {
  if (!isWebPushSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.getRegistration("/");
    if (!reg) return null;
    const sub = await reg.pushManager.getSubscription();
    return sub?.endpoint ?? null;
  } catch {
    return null;
  }
}

export async function subscribePushScope(options: {
  scope: PushScope;
  orderId?: string;
}): Promise<{ ok: true; endpoint: string } | { ok: false; error: string }> {
  if (!isWebPushSupported()) {
    return {
      ok: false,
      error: "Trình duyệt hiện tại chưa hỗ trợ thông báo đẩy Web Push.",
    };
  }

  let permission = Notification.permission;
  if (permission === "default") {
    permission = await Notification.requestPermission();
  }
  if (permission !== "granted") {
    return {
      ok: false,
      error:
        "Bạn đã từ chối quyền thông báo. Vui lòng bật lại trong cài đặt trình duyệt.",
    };
  }

  const keyRes = await fetch("/api/push/vapid-public-key", {
    cache: "no-store",
  });
  const keyData = (await keyRes.json().catch(() => ({}))) as {
    publicKey?: string;
    error?: string;
  };
  if (!keyRes.ok || !keyData.publicKey) {
    return {
      ok: false,
      error: keyData.error ?? "Không lấy được khóa thông báo từ máy chủ.",
    };
  }

  const reg = await getReadyRegistration();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(keyData.publicKey),
    });
  }

  const json = sub.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!sub.endpoint || !p256dh || !auth) {
    return {
      ok: false,
      error: "Trình duyệt không cấp đủ khóa mã hóa Web Push.",
    };
  }

  const saveRes = await fetch("/api/push/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      scope: options.scope,
      orderId: options.orderId,
      subscription: {
        endpoint: sub.endpoint,
        keys: { p256dh, auth },
      },
    }),
  });
  const saveBody = (await saveRes.json().catch(() => ({}))) as {
    error?: string;
  };
  if (!saveRes.ok) {
    return {
      ok: false,
      error: saveBody.error ?? "Không thể lưu đăng ký thông báo.",
    };
  }

  saveStoredPushTarget(
    buildPushTargetKey(options.scope, options.orderId),
    sub.endpoint,
  );
  return { ok: true, endpoint: sub.endpoint };
}

export async function unsubscribePushScope(options: {
  scope: PushScope;
  orderId?: string;
}): Promise<boolean> {
  const targetKey = buildPushTargetKey(options.scope, options.orderId);
  const endpoint =
    (await getBrowserPushEndpoint()) ?? loadStoredPushTarget(targetKey);
  saveStoredPushTarget(targetKey, null);
  if (!endpoint) return true;

  try {
    const res = await fetch("/api/push/unsubscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint,
        scope: options.scope,
        orderId: options.orderId,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
