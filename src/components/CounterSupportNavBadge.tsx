"use client";

import { useCallback, useEffect, useState } from "react";

export function CounterSupportNavBadge() {
  const [totalUnread, setTotalUnread] = useState(0);

  const refreshUnread = useCallback(async () => {
    try {
      const res = await fetch("/api/counter/support/unread", {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = (await res.json()) as { totalUnread?: number };
      if (typeof data.totalUnread === "number") {
        setTotalUnread(data.totalUnread);
      }
    } catch {
      // Ignore transient network errors
    }
  }, []);

  useEffect(() => {
    void refreshUnread();

    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshUnread();
      }
    }, 20000);

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void refreshUnread();
      }
    };
    const onUpdated = () => {
      void refreshUnread();
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("counter-support-updated", onUpdated);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("counter-support-updated", onUpdated);
    };
  }, [refreshUnread]);

  if (totalUnread <= 0) return null;

  return (
    <span className="ml-1.5 inline-flex min-w-4 items-center justify-center border border-[#291B16] bg-[#FFC83D] px-1 font-mono text-[10px] font-bold leading-4 text-[#291B16]">
      {totalUnread}
    </span>
  );
}
