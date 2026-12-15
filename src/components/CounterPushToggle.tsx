"use client";

import { BellRing, BellOff } from "lucide-react";
import { useEffect, useState } from "react";
import {
  getBrowserPushEndpoint,
  isWebPushSupported,
  loadStoredPushTarget,
  subscribePushScope,
  unsubscribePushScope,
} from "@/lib/push-client";

export function CounterPushToggle() {
  const [supported, setSupported] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ok = isWebPushSupported();
    setSupported(ok);
    if (!ok || Notification.permission !== "granted") return;

    const stored = loadStoredPushTarget("counter");
    if (!stored) return;
    void getBrowserPushEndpoint().then((current) => {
      if (current && current === stored) {
        setEnabled(true);
      }
    });
  }, []);

  async function handleToggle() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (enabled) {
        await unsubscribePushScope({ scope: "counter" });
        setEnabled(false);
      } else {
        const res = await subscribePushScope({ scope: "counter" });
        if (!res.ok) {
          setError(res.error);
        } else {
          setEnabled(true);
        }
      }
    } finally {
      setBusy(false);
    }
  }

  if (!supported) return null;

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={handleToggle}
        title={
          error ??
          "Nhận thông báo đẩy kể cả khi thu nhỏ cửa sổ trình duyệt lúc có đơn mới"
        }
        className={`inline-flex select-none items-center gap-1.5 rounded-control border px-3 py-1.5 text-xs font-medium transition-colors ${
          enabled
            ? "border-success bg-success-soft text-success hover:bg-success-soft"
            : "border-line bg-paper text-muted hover:text-ink"
        }`}
      >
        {enabled ? (
          <BellRing className="h-3.5 w-3.5" />
        ) : (
          <BellOff className="h-3.5 w-3.5" />
        )}
        <span>{enabled ? "Báo đẩy: Bật" : "Báo đẩy: Tắt"}</span>
      </button>
      {error ? (
        <span className="text-label font-medium text-danger">{error}</span>
      ) : null}
    </div>
  );
}
