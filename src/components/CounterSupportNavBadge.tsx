"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  COUNTER_SUPPORT_EVENT,
  SUPPORT_BROADCAST_CHANNEL,
} from "@/domain/support-sync";

export function CounterSupportNavBadge() {
  const pathname = usePathname() ?? "";
  const isSupportPage = pathname.startsWith("/counter/support");

  const [totalUnread, setTotalUnread] = useState(0);
  const reqGenRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const refreshUnread = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqGen = ++reqGenRef.current;

    try {
      const res = await fetch("/api/counter/support/unread", {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!res.ok) return;
      const data = (await res.json()) as { totalUnread?: number };
      if (reqGen !== reqGenRef.current) return;
      if (typeof data.totalUnread === "number") {
        setTotalUnread(Math.max(0, data.totalUnread));
      }
    } catch {
      // Ignore abort / transient network errors
    }
  }, []);

  useEffect(() => {
    const onUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ totalUnread?: number }>).detail;
      if (detail && typeof detail.totalUnread === "number") {
        abortRef.current?.abort();
        reqGenRef.current += 1;
        setTotalUnread(Math.max(0, detail.totalUnread));
      } else if (!isSupportPage) {
        void refreshUnread();
      }
    };

    window.addEventListener(COUNTER_SUPPORT_EVENT, onUpdated);

    // While on /counter/support, CounterSupportClient is the sole unread authority
    if (isSupportPage) {
      abortRef.current?.abort();
      return () => {
        window.removeEventListener(COUNTER_SUPPORT_EVENT, onUpdated);
      };
    }

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        channel = new BroadcastChannel(SUPPORT_BROADCAST_CHANNEL);
        channel.onmessage = (event) => {
          if (
            event.data?.type === "chat_mutated" &&
            event.data?.scope === "counter"
          ) {
            void refreshUnread();
          }
        };
      } catch {
        channel = null;
      }
    }

    void refreshUnread();

    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshUnread();
      }
    }, 20000);

    const onWakeup = () => {
      if (document.visibilityState === "visible") {
        void refreshUnread();
      }
    };
    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === "PHOTOCOPY115_PUSH") {
        void refreshUnread();
      }
    };

    document.addEventListener("visibilitychange", onWakeup);
    window.addEventListener("focus", onWakeup);
    const sw = typeof navigator !== "undefined" ? navigator.serviceWorker : null;
    sw?.addEventListener("message", onSwMessage);

    return () => {
      window.clearInterval(id);
      abortRef.current?.abort();
      document.removeEventListener("visibilitychange", onWakeup);
      window.removeEventListener("focus", onWakeup);
      sw?.removeEventListener("message", onSwMessage);
      window.removeEventListener(COUNTER_SUPPORT_EVENT, onUpdated);
      channel?.close();
    };
  }, [isSupportPage, refreshUnread]);

  if (totalUnread <= 0) return null;

  return (
    <span className="ml-1.5 inline-flex min-w-4 items-center justify-center border border-[#291B16] bg-[#FFC83D] px-1 font-mono text-[10px] font-bold leading-4 text-[#291B16]">
      {totalUnread}
    </span>
  );
}
