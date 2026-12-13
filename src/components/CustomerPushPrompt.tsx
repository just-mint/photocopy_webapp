"use client";

import { Bell, BellOff, Download, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import {
  buildPushTargetKey,
  getBrowserPushEndpoint,
  isIosNeedsHomeScreen,
  isWebPushSupported,
  loadStoredPushTarget,
  subscribePushScope,
  unsubscribePushScope,
} from "@/lib/push-client";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

interface CustomerPushPromptProps {
  scope: "order" | "account";
  orderId?: string;
  pickupCode?: string;
}

export function CustomerPushPrompt({
  scope,
  orderId,
  pickupCode,
}: CustomerPushPromptProps) {
  const [supported, setSupported] = useState(false);
  const [iosTip, setIosTip] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [installEvent, setInstallEvent] =
    useState<BeforeInstallPromptEvent | null>(null);

  const targetKey = buildPushTargetKey(scope, orderId);

  useEffect(() => {
    const ok = isWebPushSupported();
    setSupported(ok);
    setIosTip(isIosNeedsHomeScreen());

    if (ok && Notification.permission === "granted") {
      const storedEndpoint = loadStoredPushTarget(targetKey);
      if (storedEndpoint) {
        void getBrowserPushEndpoint().then((current) => {
          if (current && current === storedEndpoint) {
            setEnabled(true);
          }
        });
      }
    }

    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setInstallEvent(null);

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [targetKey]);

  async function handleTogglePush() {
    if (busy) return;
    setBusy(true);
    setError(null);

    try {
      if (enabled) {
        await unsubscribePushScope({ scope, orderId });
        setEnabled(false);
      } else {
        const res = await subscribePushScope({ scope, orderId });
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

  async function handleInstallPwa() {
    if (!installEvent) return;
    await installEvent.prompt();
    const choice = await installEvent.userChoice.catch(() => ({
      outcome: "dismissed" as const,
    }));
    if (choice.outcome === "accepted") {
      setInstallEvent(null);
    }
  }

  if (!supported && !iosTip && !installEvent) {
    return null;
  }

  return (
    <section className="pixel-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center border-2 border-[#241917] bg-[#E89B81] text-[#241917]">
              {enabled ? (
                <Bell className="h-3.5 w-3.5" />
              ) : (
                <Smartphone className="h-3.5 w-3.5" />
              )}
            </span>
            <h2 className="text-sm font-bold text-[#241917]">
              {scope === "order"
                ? `Nhận báo về máy khi đơn ${pickupCode ?? ""} in xong`
                : "Thông báo đẩy & Cài App Photocopy 115"}
            </h2>
          </div>
          <p className="mt-1 text-xs text-[#63534B]">
            {enabled
              ? "Đã bật thông báo đẩy · Điện thoại sẽ rung/báo ngay kể cả khi khóa màn hình lúc quầy báo in xong hoặc cập nhật đơn."
              : "Không cần mở giữ trình duyệt — nhận thông báo ngay khi quầy in xong, yêu cầu đặt cọc hoặc gửi ghi chú mới."}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {installEvent ? (
            <button
              type="button"
              onClick={handleInstallPwa}
              className="pixel-btn inline-flex select-none items-center gap-1.5 bg-[#FFFDF8] px-3 py-1.5 text-xs font-bold text-[#241917] hover:bg-[#EBE1CF]"
            >
              <Download className="h-3.5 w-3.5 text-[#C82829]" />
              <span>Cài App</span>
            </button>
          ) : null}

          {supported ? (
            <button
              type="button"
              disabled={busy}
              onClick={handleTogglePush}
              className={`pixel-btn inline-flex select-none items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold transition-colors disabled:opacity-50 ${
                enabled
                  ? "bg-[#DCFCE7] text-[#14532D] hover:bg-[#BBF7D0]"
                  : "bg-[#2B5B84] text-white hover:bg-[#1E4363]"
              }`}
            >
              {enabled ? (
                <>
                  <BellOff className="h-3.5 w-3.5" />
                  <span>{busy ? "Đang tắt..." : "Đang bật · Tắt"}</span>
                </>
              ) : (
                <>
                  <Bell className="h-3.5 w-3.5" />
                  <span>{busy ? "Đang bật..." : "Bật thông báo"}</span>
                </>
              )}
            </button>
          ) : null}
        </div>
      </div>

      {iosTip ? (
        <p className="mt-2.5 border-2 border-dashed border-[#241917]/30 bg-[#F6EFE2] px-3 py-2 text-[11px] text-[#63534B]">
          <strong>Trên iPhone/iPad (Safari):</strong> bấm nút{" "}
          <strong>Chia sẻ (Share)</strong> rồi chọn{" "}
          <strong>Thêm vào MH chính (Add to Home Screen)</strong>, sau đó mở app
          từ màn hình chính để bật thông báo đẩy.
        </p>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="mt-2.5 border-2 border-[#C82829] bg-[#FEE2E2] px-3 py-1.5 text-xs text-[#991B1B]"
        >
          {error}
        </p>
      ) : null}
    </section>
  );
}
