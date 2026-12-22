"use client";

import {
  AlertCircle,
  Archive,
  Bell,
  BellOff,
  Check,
  CheckSquare,
  ClipboardList,
  Clock,
  Copy,
  FileText,
  Loader2,
  Phone,
  Printer,
  Search,
  Square,
  Volume2,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  computeOrderWaitStatus,
  formatOrderSummaryText,
  matchesCounterOrderSearch,
} from "@/domain/counter-tools";
import {
  COLOR_LABELS,
  COVER_LABELS,
  FINISHING_LABELS,
  ORDER_STATUS_META,
  ORIENTATION_LABELS,
  SIDES_LABELS,
  formatBytes,
} from "@/domain/labels";
import { balanceFor } from "@/domain/balance";
import { formatVnd } from "@/domain/pricing";
import type { OrderStatus } from "@/domain/types";
import type {
  CounterJobItem,
  CounterOrderItem,
  CounterQueueData,
} from "@/server/counter";
import { CounterPushToggle } from "./CounterPushToggle";
import { DirectPrintModal } from "./DirectPrintModal";

interface CounterQueueClientProps {
  initialData: CounterQueueData;
}

type StatusFilter =
  | "all"
  | "awaiting_deposit"
  | "queued"
  | "printing"
  | "ready";

const STATUS_BORDER_ACCENT: Record<OrderStatus, string> = {
  awaiting_deposit: "border-l-4 border-l-[#984500]",
  queued: "border-l-4 border-l-[#685046]",
  printing: "border-l-4 border-l-[#176347]",
  ready: "border-l-4 border-l-[#176347]",
  picked_up: "border-l-4 border-l-[#D9C7AA]",
  cancelled: "border-l-4 border-l-[#B9231B]",
};

function playNewOrderChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, start: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration);
    };

    playTone(880, now, 0.14);
    playTone(1174.66, now + 0.13, 0.24);
    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 600);
  } catch {
    // Ignore autoplay restriction before user interaction
  }
}

const PRINTED_JOBS_STORAGE_KEY = "photocopy115:printed-jobs:v1";

function loadPrintedJobsFromStorage(): Record<string, string[]> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(PRINTED_JOBS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const clean: Record<string, string[]> = {};
    for (const [dateKey, ids] of Object.entries(parsed)) {
      if (Array.isArray(ids)) {
        clean[dateKey] = ids.filter((id): id is string => typeof id === "string");
      }
    }
    return clean;
  } catch {
    return {};
  }
}

function savePrintedJobsToStorage(map: Record<string, string[]>): void {
  if (typeof window === "undefined") return;
  try {
    const recentEntries = Object.entries(map)
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, 2);
    window.localStorage.setItem(
      PRINTED_JOBS_STORAGE_KEY,
      JSON.stringify(Object.fromEntries(recentEntries)),
    );
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function formatTimeHhMm(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleTimeString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Ho_Chi_Minh",
  });
}

export function CounterQueueClient({ initialData }: CounterQueueClientProps) {
  const [queue, setQueue] = useState<CounterQueueData>(initialData);
  const [tab, setTab] = useState<"active" | "closed">("active");
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [muted, setMuted] = useState(false);
  const [togglingOpen, setTogglingOpen] = useState(false);
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [cancelConfirmId, setCancelConfirmId] = useState<string | null>(null);
  const [copiedPhoneId, setCopiedPhoneId] = useState<string | null>(null);
  const [copiedSummaryId, setCopiedSummaryId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [nowMs, setNowMs] = useState<number>(
    () => Date.parse(initialData.updatedAt) || 0,
  );
  const [printedJobsByDate, setPrintedJobsByDate] = useState<
    Record<string, string[]>
  >({});

  const [transfers, setTransfers] = useState<Record<string, string>>({});
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [printTarget, setPrintTarget] = useState<{
    order: CounterOrderItem;
    job: CounterJobItem;
  } | null>(null);
  const [cancellingDispatchId, setCancellingDispatchId] = useState<
    string | null
  >(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const knownActiveIdsRef = useRef<Set<string>>(
    new Set(initialData.activeOrders.map((o) => o.id)),
  );
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  const refreshQueue = useCallback(async () => {
    try {
      const res = await fetch("/api/counter/queue", { cache: "no-store" });
      if (!res.ok) return;
      const fresh = (await res.json()) as CounterQueueData;

      let hasNewOrder = false;
      for (const order of fresh.activeOrders) {
        if (!knownActiveIdsRef.current.has(order.id)) {
          hasNewOrder = true;
          knownActiveIdsRef.current.add(order.id);
        }
      }
      if (hasNewOrder && !mutedRef.current) {
        playNewOrderChime();
      }
      setQueue(fresh);
      setNowMs(Date.now());
    } catch {
      // Ignore transient poll error
    }
  }, []);

  useEffect(() => {
    setNowMs(Date.now());
    setPrintedJobsByDate(loadPrintedJobsFromStorage());

    const waitTimer = setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      event.preventDefault();
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      clearInterval(waitTimer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const hasInFlightDispatches = useMemo(
    () =>
      queue.activeOrders.some((o) =>
        o.jobs.some(
          (j) =>
            j.latestDispatch?.status === "pending" ||
            j.latestDispatch?.status === "printing",
        ),
      ),
    [queue.activeOrders],
  );

  useEffect(() => {
    const intervalMs = hasInFlightDispatches ? 2000 : 5000;
    const interval = setInterval(() => {
      if (!document.hidden) {
        void refreshQueue();
      }
    }, intervalMs);

    const onVisibility = () => {
      if (!document.hidden) {
        void refreshQueue();
      }
    };
    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === "PHOTOCOPY115_PUSH") {
        void refreshQueue();
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    const sw = typeof navigator !== "undefined" ? navigator.serviceWorker : null;
    sw?.addEventListener("message", onSwMessage);

    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
      sw?.removeEventListener("message", onSwMessage);
    };
  }, [refreshQueue, hasInFlightDispatches]);

  async function cancelDispatch(dispatchId: string) {
    setCancellingDispatchId(dispatchId);
    setActionError(null);
    try {
      const res = await fetch(`/api/counter/print-dispatches/${dispatchId}`, {
        method: "DELETE",
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setActionError(data.error ?? "Không thể hủy lệnh in.");
      } else {
        await refreshQueue();
      }
    } catch {
      setActionError("Lỗi kết nối khi hủy lệnh in.");
    } finally {
      setCancellingDispatchId(null);
    }
  }

  async function toggleShopOpen() {
    if (togglingOpen) return;
    setTogglingOpen(true);
    setActionError(null);
    try {
      const res = await fetch("/api/counter/shop-status", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isOpen: !queue.isOpen }),
      });
      if (res.ok) {
        const data = (await res.json()) as { isOpen: boolean };
        setQueue((prev) => ({ ...prev, isOpen: data.isOpen }));
      }
    } finally {
      setTogglingOpen(false);
    }
  }

  function getOrderPriceNumber(order: CounterOrderItem): number {
    const raw = priceDrafts[order.id];
    if (raw !== undefined && /^\d+$/.test(raw.trim())) {
      return Number(raw.trim());
    }
    return order.finalPriceVnd ?? order.estimatedPriceVnd;
  }

  function getOrderNoteValue(order: CounterOrderItem): string {
    return noteDrafts[order.id] ?? order.operatorNote ?? "";
  }

  async function runOrderAction(
    orderId: string,
    payload: Record<string, unknown>,
  ) {
    setBusyOrderId(orderId);
    setActionError(null);
    try {
      const res = await fetch(`/api/counter/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        hadInFlightPrintingDispatches?: boolean;
      };
      if (!res.ok) {
        setActionError(data.error ?? "Không thể cập nhật đơn hàng.");
      } else {
        setCancelConfirmId(null);
        if (data.hadInFlightPrintingDispatches) {
          setActionError(
            "Đã hủy đơn, nhưng có tệp vừa được đẩy sang máy in Windows — hãy kiểm tra/hủy trực tiếp trên máy in để tránh ra giấy.",
          );
        }
        await refreshQueue();
      }
    } catch {
      setActionError("Lỗi kết nối máy chủ.");
    } finally {
      setBusyOrderId(null);
    }
  }

  async function copyPhone(orderId: string, phone: string) {
    try {
      await navigator.clipboard.writeText(phone);
      setCopiedPhoneId(orderId);
      setTimeout(() => setCopiedPhoneId(null), 1500);
    } catch {
      // Clipboard unavailable
    }
  }

  async function copyOrderSummary(order: CounterOrderItem) {
    try {
      await navigator.clipboard.writeText(
        formatOrderSummaryText(order, queue.shopName),
      );
      setCopiedSummaryId(order.id);
      setTimeout(() => setCopiedSummaryId(null), 1500);
    } catch {
      // Clipboard unavailable
    }
  }

  function isJobPrinted(businessDate: string, jobId: string): boolean {
    return (printedJobsByDate[businessDate] ?? []).includes(jobId);
  }

  function toggleJobPrinted(businessDate: string, jobId: string) {
    setPrintedJobsByDate((prev) => {
      const current = new Set(prev[businessDate] ?? []);
      if (current.has(jobId)) {
        current.delete(jobId);
      } else {
        current.add(jobId);
      }
      const next: Record<string, string[]> = {
        ...prev,
        [businessDate]: Array.from(current),
      };
      savePrintedJobsToStorage(next);
      return next;
    });
  }

  const countsByStatus = useMemo(() => {
    const counts: Record<StatusFilter, number> = {
      all: queue.activeOrders.length,
      awaiting_deposit: 0,
      queued: 0,
      printing: 0,
      ready: 0,
    };
    for (const o of queue.activeOrders) {
      if (o.status in counts) {
        counts[o.status as Exclude<StatusFilter, "all">]++;
      }
    }
    return counts;
  }, [queue.activeOrders]);

  const displayedOrders = useMemo(() => {
    const base =
      tab === "closed"
        ? queue.closedTodayOrders
        : filter === "all"
          ? queue.activeOrders
          : queue.activeOrders.filter((o) => o.status === filter);

    if (!searchQuery.trim()) {
      return base;
    }
    return base.filter((o) => matchesCounterOrderSearch(o, searchQuery));
  }, [tab, filter, searchQuery, queue.activeOrders, queue.closedTodayOrders]);

  return (
    <div className="space-y-5">
      {/* Top operational control bar */}
      <div className="paper-card flex flex-wrap items-center justify-between gap-4 p-4 sm:p-5">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-[#291B16]">
            Hàng đợi quầy in
          </h1>
          <p className="mt-0.5 text-xs text-[#685046]">
            Tự động làm mới mỗi 5 giây · Giờ mở cửa: {queue.openingHoursText}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/counter/settings#printers"
            title={
              queue.printAgent.online
                ? `Print Agent trực tuyến (${queue.printAgent.host || "Windows"})`
                : "Bấm để cài đặt Print Agent và danh sách máy in"
            }
            className={`inline-flex select-none items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
              queue.printAgent.online
                ? "border-[#176347] bg-[#D6EED9] text-[#176347]"
                : "border-[#F2E3C5] bg-[#FFFCF2] text-[#685046] hover:text-[#291B16]"
            }`}
          >
            {queue.printAgent.online ? (
              <Wifi className="h-3.5 w-3.5" />
            ) : (
              <WifiOff className="h-3.5 w-3.5" />
            )}
            <span>
              {queue.printAgent.online
                ? `Máy in: ${queue.printers.filter((p) => p.isEnabled && !p.isHidden && p.isOnline).length}/${queue.printers.filter((p) => p.isEnabled && !p.isHidden).length} sẵn sàng`
                : queue.printAgent.configured
                  ? "Print Agent: Ngoại tuyến"
                  : "Chưa kết nối máy in"}
            </span>
          </Link>

          <button
            type="button"
            onClick={() => {
              const nextMuted = !muted;
              setMuted(nextMuted);
              if (!nextMuted) playNewOrderChime();
            }}
            className={`inline-flex select-none items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
              muted
                ? "border-[#F2E3C5] bg-[#FFFCF2] text-[#685046]"
                : "border-[#176347] bg-[#D6EED9] text-[#176347]"
            }`}
          >
            {muted ? (
              <BellOff className="h-3.5 w-3.5" />
            ) : (
              <Bell className="h-3.5 w-3.5" />
            )}
            <span>{muted ? "Chuông: Tắt" : "Chuông: Bật"}</span>
          </button>

          <button
            type="button"
            onClick={playNewOrderChime}
            className="inline-flex select-none items-center gap-1.5 rounded-lg border border-[#F2E3C5] bg-white px-3 py-1.5 text-xs font-medium text-[#685046] hover:text-[#291B16]"
          >
            <Volume2 className="h-3.5 w-3.5" />
            <span>Thử chuông</span>
          </button>

          <CounterPushToggle />

          <button
            type="button"
            disabled={togglingOpen}
            onClick={toggleShopOpen}
            className={`select-none rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              queue.isOpen
                ? "border-[#BFE6C5] bg-[#D6EED9] text-[#176347] hover:bg-[#D6EED9]"
                : "border-[#FFC83D] bg-[#FFEDAB] text-[#984500] hover:bg-[#FFEDAB]"
            }`}
          >
            {queue.isOpen
              ? "Đang mở cửa (Bấm để tạm nghỉ)"
              : "Đang nghỉ · Nhận đơn trước (Bấm để mở)"}
          </button>
        </div>
      </div>

      {/* Tabs, Search & Status Filter */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 border-2 border-[#291B16] bg-[#F2E3C5] p-0.5">
            <button
              type="button"
              onClick={() => setTab("active")}
              className={`select-none px-3 py-1.5 text-xs font-bold transition-colors ${
                tab === "active"
                  ? "bg-[#176347] text-white"
                  : "text-[#291B16] hover:bg-[#FFF3D9]"
              }`}
            >
              Đang mở ({queue.activeOrders.length})
            </button>
            <button
              type="button"
              onClick={() => setTab("closed")}
              className={`select-none px-3 py-1.5 text-xs font-bold transition-colors ${
                tab === "closed"
                  ? "bg-[#176347] text-white"
                  : "text-[#291B16] hover:bg-[#FFF3D9]"
              }`}
            >
              Đã đóng hôm nay ({queue.closedTodayOrders.length})
            </button>
          </div>

          <div className="relative min-w-[240px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#685046]" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  if (searchQuery) {
                    setSearchQuery("");
                  } else {
                    e.currentTarget.blur();
                  }
                }
              }}
              placeholder="Tìm mã, tên, SĐT, tên file..."
              aria-label="Tìm nhanh đơn hàng"
              className="pixel-inset w-full py-1.5 pr-12 pl-8.5 text-xs text-[#291B16] placeholder:text-[#685046] outline-none"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Xóa tìm kiếm"
                className="absolute top-1/2 right-2 -translate-y-1/2 p-0.5 text-[#685046] hover:bg-[#F2E3C5] hover:text-[#291B16]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : (
              <kbd className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 border-2 border-[#291B16] bg-[#FFF3D9] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#291B16]">
                /
              </kbd>
            )}
          </div>
        </div>

        {tab === "active" ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "all", label: "Tất cả" },
                { id: "awaiting_deposit", label: "Chờ cọc" },
                { id: "queued", label: "Chờ xử lý" },
                { id: "printing", label: "Đang in" },
                { id: "ready", label: "Đã in xong" },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setFilter(pill.id)}
                className={`pixel-btn-sm select-none px-2.5 py-1 text-xs font-bold tabular-nums ${
                  filter === pill.id
                    ? "bg-[#176347] text-white"
                    : "bg-[#FFFCF2] text-[#291B16] hover:bg-[#FFF3D9]"
                }`}
              >
                {pill.label} ({countsByStatus[pill.id]})
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {actionError ? (
        <div
          role="alert"
          className="rounded-xl border border-[#B9231B] bg-[#FFD9CB] px-4 py-2.5 text-sm text-[#AE1423]"
        >
          {actionError}
        </div>
      ) : null}

      {/* Order list */}
      {displayedOrders.length === 0 ? (
        <div className="paper-card px-6 py-12 text-center text-sm text-[#685046]">
          {searchQuery.trim() ? (
            <div className="space-y-2">
              <p>
                Không tìm thấy đơn nào khớp với &ldquo;{searchQuery.trim()}&rdquo;.
              </p>
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="rounded-lg border border-[#F2E3C5] bg-white px-3 py-1.5 text-xs font-medium text-[#176347] hover:bg-[#FFFCF2]"
              >
                Xóa tìm kiếm (Esc)
              </button>
            </div>
          ) : tab === "active" ? (
            "Hiện không có đơn nào trong mục này."
          ) : (
            "Hôm nay chưa có đơn nào hoàn tất hoặc đã hủy."
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {displayedOrders.map((order) => {
            const statusMeta = ORDER_STATUS_META[order.status as OrderStatus];
            const isBusy = busyOrderId === order.id;
            const isClosed =
              order.status === "picked_up" || order.status === "cancelled";
            const displayedPrice =
              priceDrafts[order.id] ??
              String(order.finalPriceVnd ?? order.estimatedPriceVnd);
            const balance = balanceFor(getOrderPriceNumber(order), order);
            const transfer = transfers[order.id] ?? "";
            const pendingPrice = order.finalPriceVnd === null && order.jobs.some(job => job.detectedPages === null);
            const invalidPrice = !/^\d+$/.test(displayedPrice) || Number(displayedPrice) > 100_000_000;
            const needsPrice = invalidPrice || (pendingPrice && !priceDrafts[order.id]);
            const waitStatus = computeOrderWaitStatus(
              order.createdAt,
              order.status,
              nowMs,
            );
            const printedCount = order.jobs.filter((j) =>
              isJobPrinted(order.businessDate, j.id),
            ).length;

            return (
              <article
                key={order.id}
                className={`paper-card p-5 ${STATUS_BORDER_ACCENT[order.status as OrderStatus]}`}
              >
                {/* Card Header */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#F2E3C5] pb-3.5">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-pixel text-2xl font-bold tracking-tight text-[#B9231B] tabular-nums">
                      {order.pickupCode}
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#291B16]">
                          {order.customerName}
                        </span>
                        <a
                          href={`tel:${order.customerPhone}`}
                          className="inline-flex items-center gap-1 font-mono text-xs text-[#176347] hover:underline tabular-nums"
                        >
                          <Phone className="h-3 w-3" />
                          <span>{order.customerPhone}</span>
                        </a>
                        <button
                          type="button"
                          onClick={() =>
                            copyPhone(order.id, order.customerPhone)
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-[#F2E3C5] bg-[#FFFCF2] px-2 py-0.5 text-[11px] text-[#685046] hover:text-[#291B16]"
                        >
                          {copiedPhoneId === order.id ? (
                            <>
                              <Check className="h-3 w-3 text-[#176347]" />
                              <span>Đã chép</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>Chép</span>
                            </>
                          )}
                        </button>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-xs text-[#685046] tabular-nums">
                        <span>
                          Gửi lúc {formatTimeHhMm(order.createdAt)} ·{" "}
                          {order.jobs.length} mục in
                        </span>
                        {!isClosed && waitStatus.label ? (
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] ${
                              waitStatus.isOverdue
                                ? "border-[#FFC83D] bg-[#FFEDAB] font-semibold text-[#984500]"
                                : "border-[#F2E3C5] bg-[#FFFCF2] text-[#685046]"
                            }`}
                          >
                            <Clock className="h-3 w-3" />
                            <span>
                              {waitStatus.label}
                              {waitStatus.isOverdue ? " · Ưu tiên" : ""}
                            </span>
                          </span>
                        ) : null}
                        {!isClosed &&
                        (order.jobs.length > 1 || printedCount > 0) ? (
                          <span
                            className={`rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${
                              printedCount === order.jobs.length
                                ? "border-[#BFE6C5] bg-[#D6EED9] text-[#176347]"
                                : "border-[#F2E3C5] bg-[#FFFCF2] text-[#685046]"
                            }`}
                          >
                            Đã in {printedCount}/{order.jobs.length} mục
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`border-2 px-2 py-0.5 text-[11px] font-bold ${
                        order.orderChannel === "direct"
                          ? "border-[#861B16] bg-[#FFD9CB]/65 text-[#861B16]"
                          : "border-[#104632] bg-[#D6EED9] text-[#104632]"
                      }`}
                    >
                      {order.orderChannel === "direct"
                        ? "Tại quầy"
                        : "Đặt từ xa"}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyOrderSummary(order)}
                      className="pixel-btn-sm inline-flex min-w-[122px] select-none items-center justify-center gap-1 bg-[#FFF3D9] px-2.5 py-1 text-xs font-bold text-[#291B16] hover:bg-[#FFFCF2]"
                    >
                      {copiedSummaryId === order.id ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#176347]" />
                          <span className="text-[#176347]">Đã chép</span>
                        </>
                      ) : (
                        <>
                          <ClipboardList className="h-3.5 w-3.5 text-[#685046]" />
                          <span>Copy tóm tắt</span>
                        </>
                      )}
                    </button>
                    {order.depositPaid ? (
                      <span className="rounded-lg border border-[#BFE6C5] bg-[#D6EED9] px-2.5 py-1 text-xs font-medium text-[#176347]">
                        Đã nhận cọc
                      </span>
                    ) : null}
                    {order.paymentMethod !== "none" ? (
                      <span className="rounded-lg border border-[#F2E3C5] bg-[#FFFCF2] px-2.5 py-1 text-xs font-medium text-[#291B16]">
                        {order.paymentMethod === "cash"
                          ? "Đã thu Tiền mặt"
                          : "Đã thu VietQR"}
                      </span>
                    ) : null}
                    <span
                      className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${statusMeta.badgeClass}`}
                    >
                      {statusMeta.label}
                    </span>
                  </div>
                </div>

                {/* Print Jobs */}
                <div className="mt-4 space-y-3">
                  {order.jobs.map((job, idx) => {
                    const jobPrinted = isJobPrinted(order.businessDate, job.id);
                    return (
                      <div
                        key={job.id}
                        className={`rounded-xl border p-3.5 transition-colors ${
                          jobPrinted && !isClosed
                            ? "border-[#BFE6C5] bg-[#D6EED9]/60"
                            : "border-[#F2E3C5] bg-[#FFFCF2]"
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              {!isClosed ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    toggleJobPrinted(order.businessDate, job.id)
                                  }
                                  aria-pressed={jobPrinted}
                                  className={`inline-flex select-none items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                                    jobPrinted
                                      ? "border-[#BFE6C5] bg-[#D6EED9] text-[#176347]"
                                      : "border-[#F2E3C5] bg-white text-[#685046] hover:text-[#291B16]"
                                  }`}
                                >
                                  {jobPrinted ? (
                                    <CheckSquare className="h-3.5 w-3.5" />
                                  ) : (
                                    <Square className="h-3.5 w-3.5" />
                                  )}
                                  <span>{jobPrinted ? "Đã in" : "Chưa in"}</span>
                                </button>
                              ) : null}
                              <p className="text-sm font-medium text-[#291B16]">
                                {idx + 1}.{" "}
                                {job.jobKind === "image_bundle"
                                  ? `Bộ ${job.originalFilenames.length} ảnh (${job.originalFilenames.join(", ")})`
                                  : job.originalFilenames[0]}{" "}
                                <span className="font-mono text-xs text-[#685046] tabular-nums">
                                  ({formatBytes(job.totalSizeBytes)})
                                </span>
                              </p>
                            </div>

                          <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
                            <span className="rounded-md bg-[#291B16] px-2 py-0.5 font-mono font-semibold text-white tabular-nums">
                              {job.copies} BẢN
                            </span>
                            <span className="rounded-md border border-[#F2E3C5] bg-white px-2 py-0.5 font-semibold text-[#291B16]">
                              {job.paperSize}
                            </span>
                            <span
                              className={`rounded-md border px-2 py-0.5 font-semibold ${
                                job.paperOrientation === "landscape"
                                  ? "border-[#176347] bg-[#D6EED9] text-[#176347]"
                                  : "border-[#F2E3C5] bg-white text-[#291B16]"
                              }`}
                            >
                              {(
                                ORIENTATION_LABELS[job.paperOrientation] ??
                                "Theo tệp"
                              ).toUpperCase()}
                            </span>
                            <span
                              className={`rounded-md border px-2 py-0.5 font-semibold ${
                                job.colorMode === "color"
                                  ? "border-[#FFC83D] bg-[#FFEDAB] text-[#984500]"
                                  : "border-[#F2E3C5] bg-white text-[#291B16]"
                              }`}
                            >
                              {(
                                COLOR_LABELS[job.colorMode] ?? job.colorMode
                              ).toUpperCase()}
                            </span>
                            <span className="rounded-md border border-[#F2E3C5] bg-white px-2 py-0.5 font-semibold text-[#291B16]">
                              {(
                                SIDES_LABELS[job.sides] ?? job.sides
                              ).toUpperCase()}
                            </span>
                            {job.detectedPages !== null ? (
                              <span className="rounded-md border border-[#F2E3C5] bg-white px-2 py-0.5 font-mono text-[#291B16] tabular-nums">
                                {job.detectedPages} trang
                              </span>
                            ) : (
                              <span className="rounded-md border border-[#FFC83D] bg-[#FFEDAB] px-2 py-0.5 text-[#984500]">
                                Chưa rõ số trang
                              </span>
                            )}
                            {job.coverType !== "none" ? (
                              <span className="rounded-md border border-[#176347] bg-[#D6EED9] px-2 py-0.5 font-medium text-[#176347]">
                                {COVER_LABELS[job.coverType] ?? job.coverType}
                              </span>
                            ) : null}
                            {job.finishing !== "none" ? (
                              <span className="rounded-md border border-[#176347] bg-[#D6EED9] px-2 py-0.5 font-semibold text-[#176347]">
                                {FINISHING_LABELS[job.finishing] ??
                                  job.finishing}
                              </span>
                            ) : null}
                            {job.bindingGutter ? (
                              <span className="rounded-md border border-[#FFC83D] bg-[#FFEDAB] px-2 py-0.5 font-semibold text-[#875500]">
                                Chừa lề đóng cuốn
                              </span>
                            ) : null}
                            {job.pagesPerSide === 2 ? (
                              <span className="rounded-md border border-[#F2E3C5] bg-white px-2 py-0.5 font-medium text-[#291B16]">
                                2 trang/mặt
                              </span>
                            ) : null}
                            {job.pageRange !== "all" ? (
                              <span className="rounded-md border border-[#F2E3C5] bg-white px-2 py-0.5 font-mono text-[#291B16]">
                                Trang: {job.pageRange}
                              </span>
                            ) : null}
                          </div>

                          {job.customerNote ? (
                            <p className="mt-2 border-l-2 border-[#176347] pl-2.5 text-xs text-[#291B16]">
                              <strong>Khách dặn:</strong> {job.customerNote}
                            </p>
                          ) : null}

                          {job.latestDispatch &&
                          job.latestDispatch.status !== "cancelled" ? (
                            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                              {job.latestDispatch.status === "pending" ? (
                                <span className="inline-flex items-center gap-1.5 rounded-md border border-[#FFC83D] bg-[#FFEDAB] px-2 py-0.5 font-medium text-[#984500]">
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                  <span>
                                    Đang chờ máy in:{" "}
                                    {job.latestDispatch.printerDisplayName} (
                                    {job.latestDispatch.copies} bản)
                                  </span>
                                  <button
                                    type="button"
                                    disabled={
                                      cancellingDispatchId ===
                                      job.latestDispatch.id
                                    }
                                    onClick={() =>
                                      void cancelDispatch(
                                        job.latestDispatch!.id,
                                      )
                                    }
                                    className="ml-1 underline hover:no-underline disabled:opacity-50"
                                  >
                                    Hủy lệnh
                                  </button>
                                </span>
                              ) : job.latestDispatch.status === "printing" ? (
                                <span className="inline-flex items-center gap-1.5 rounded-md border border-[#176347] bg-[#D6EED9] px-2 py-0.5 font-medium text-[#176347]">
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                  <span>
                                    Đang đẩy sang{" "}
                                    {job.latestDispatch.printerDisplayName}...
                                  </span>
                                </span>
                              ) : job.latestDispatch.status === "completed" ? (
                                <span className="inline-flex items-center gap-1 rounded-md border border-[#BFE6C5] bg-[#D6EED9] px-2 py-0.5 font-medium text-[#176347]">
                                  <Check className="h-3 w-3" />
                                  <span>
                                    Đã gửi máy in:{" "}
                                    {job.latestDispatch.printerDisplayName} (
                                    {job.latestDispatch.copies} bản)
                                  </span>
                                </span>
                              ) : job.latestDispatch.status === "unknown" ? (
                                <span className="inline-flex items-center gap-1 rounded-md border border-[#FFC83D] bg-[#FFEDAB] px-2 py-0.5 font-semibold text-[#984500]">
                                  <AlertCircle className="h-3 w-3 shrink-0" />
                                  <span>
                                    Cần kiểm tra (
                                    {job.latestDispatch.printerDisplayName}):{" "}
                                    {job.latestDispatch.errorMessage ||
                                      "Chưa rõ máy in đã ra giấy chưa"}
                                  </span>
                                </span>
                              ) : job.latestDispatch.status === "failed" ? (
                                <span className="inline-flex items-center gap-1 rounded-md border border-[#F5C2C0] bg-[#FCE8E6] px-2 py-0.5 font-medium text-[#861B16]">
                                  <AlertCircle className="h-3 w-3 shrink-0" />
                                  <span>
                                    Lỗi in (
                                    {job.latestDispatch.printerDisplayName}):{" "}
                                    {job.latestDispatch.errorMessage ||
                                      "Không xác định"}
                                  </span>
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                        </div>

                        {/* File action buttons */}
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          {order.filesPurgedAt ? (
                            <span className="text-xs text-[#685046]">
                              Tệp đã tự động xóa sau 24h
                            </span>
                          ) : (
                            <>
                              {job.hasPrintPdf ? (
                                <>
                                  {order.status !== "cancelled" ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPrintTarget({ order, job })
                                      }
                                      className="inline-flex select-none items-center gap-1.5 rounded-lg bg-[#176347] px-3 py-1.5 text-xs font-bold text-white shadow-xs hover:bg-[#104632]"
                                    >
                                      <Printer className="h-3.5 w-3.5" />
                                      <span>In ngay</span>
                                    </button>
                                  ) : null}
                                  <a
                                    href={`/api/counter/orders/${order.id}/jobs/${job.id}/file?kind=print_pdf`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex select-none items-center gap-1.5 rounded-lg border border-[#F2E3C5] bg-white px-3 py-1.5 text-xs font-medium text-[#291B16] hover:bg-[#FFF3D9]"
                                  >
                                    <FileText className="h-3.5 w-3.5" />
                                    <span>
                                      {job.jobKind === "image_bundle"
                                        ? job.bindingGutter
                                          ? "Mở PDF gộp (đã chừa lề)"
                                          : "Mở PDF đã gộp"
                                        : job.bindingGutter
                                          ? "Mở PDF đã chừa lề"
                                          : "Mở PDF"}
                                    </span>
                                  </a>
                                </>
                              ) : null}

                              {job.jobKind === "pdf" && job.bindingGutter ? (
                                <a
                                  href={`/api/counter/orders/${order.id}/jobs/${job.id}/file?kind=original&index=0`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex select-none items-center gap-1.5 rounded-lg border border-[#F2E3C5] bg-white px-3 py-1.5 text-xs font-medium text-[#291B16] hover:bg-[#FFF3D9]"
                                >
                                  <FileText className="h-3.5 w-3.5" />
                                  <span>Tải PDF gốc</span>
                                </a>
                              ) : null}

                              {job.jobKind === "image_bundle" ? (
                                <a
                                  href={`/api/counter/orders/${order.id}/jobs/${job.id}/originals.zip`}
                                  className="inline-flex select-none items-center gap-1.5 rounded-lg border border-[#F2E3C5] bg-white px-3 py-1.5 text-xs font-medium text-[#291B16] hover:bg-[#FFF3D9]"
                                >
                                  <Archive className="h-3.5 w-3.5" />
                                  <span>Tải ảnh gốc (.zip)</span>
                                </a>
                              ) : job.jobKind === "office" ? (
                                <a
                                  href={`/api/counter/orders/${order.id}/jobs/${job.id}/file?kind=original&index=0`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={
                                    job.hasPrintPdf
                                      ? "inline-flex select-none items-center gap-1.5 rounded-lg border border-[#F2E3C5] bg-white px-3 py-1.5 text-xs font-medium text-[#291B16] hover:bg-[#FFF3D9]"
                                      : "inline-flex select-none items-center gap-1.5 rounded-lg bg-[#176347] px-3 py-1.5 text-xs font-medium text-white shadow-xs hover:bg-[#104632]"
                                  }
                                >
                                  <FileText className="h-3.5 w-3.5" />
                                  <span>Tải file gốc</span>
                                </a>
                              ) : null}
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                    );
                  })}
                </div>

                {/* Price & Note + Workflow Controls */}
                <div className="mt-4 border-t border-[#F2E3C5] pt-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
                    <div className="sm:col-span-3">
                      <label className="block text-xs font-medium text-[#685046]">
                        {order.isPriceEstimate
                          ? `Giá cuối (Tạm tính: ${formatVnd(order.estimatedPriceVnd)})`
                          : "Giá cuối (VND)"}
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={500}
                        disabled={isClosed || isBusy}
                        placeholder="Nhập giá sau khi kiểm tra"
                        value={pendingPrice && priceDrafts[order.id] === undefined ? "" : displayedPrice}
                        onChange={(e) =>
                          setPriceDrafts((prev) => ({
                            ...prev,
                            [order.id]: e.target.value,
                          }))
                        }
                        className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-[#FFFCF2] px-2.5 py-1.5 font-mono text-sm font-semibold text-[#291B16] tabular-nums outline-none focus:border-[#176347] focus:bg-white disabled:opacity-60"
                      />
                    </div>

                    <div className="sm:col-span-7">
                      <label className="block text-xs font-medium text-[#685046]">
                        Ghi chú gửi khách (hiện trên trang đơn)
                      </label>
                      <input
                        type="text"
                        maxLength={500}
                        disabled={isClosed || isBusy}
                        value={getOrderNoteValue(order)}
                        onChange={(e) =>
                          setNoteDrafts((prev) => ({
                            ...prev,
                            [order.id]: e.target.value,
                          }))
                        }
                        placeholder="Ví dụ: Đã chỉnh lề lại, tiền in màu 15.000đ..."
                        className="mt-1 w-full rounded-lg border border-[#F2E3C5] bg-[#FFFCF2] px-2.5 py-1.5 text-sm text-[#291B16] outline-none focus:border-[#176347] focus:bg-white disabled:opacity-60"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      {!isClosed ? (
                        <button
                          type="button"
                          disabled={isBusy || needsPrice}
                          onClick={() =>
                            runOrderAction(order.id, {
                              action: "confirm_price",
                              finalPriceVnd: getOrderPriceNumber(order),
                              operatorNote: getOrderNoteValue(order) || null,
                            })
                          }
                          className="w-full select-none rounded-lg border border-[#F2E3C5] bg-white px-3 py-1.5 text-xs font-medium text-[#291B16] hover:bg-[#FFFCF2] disabled:opacity-50"
                        >
                          Lưu giá
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {pendingPrice && !isClosed && (
                    <p className="mt-2 text-sm">Chưa rõ số trang. Kiểm tra và lưu giá cuối trước khi in hoặc thu cọc.</p>
                  )}
                  {order.depositPaid && order.status !== "picked_up" && (
                    <p className="mt-3 text-sm font-semibold" role="status">
                      {balance.needsReview ? "Cần đối soát số tiền cọc cũ." : (
                        <>
                          Đã nhận VietQR {formatVnd(order.depositAmountVnd ?? 0)} ·{" "}
                          {order.status === "cancelled" ? "Kiểm tra việc hoàn cọc"
                            : needsPrice ? "Chờ chốt giá"
                            : balance.refundVnd ? "Cần hoàn " + formatVnd(balance.refundVnd)
                            : balance.dueVnd ? "Còn thu " + formatVnd(balance.dueVnd) : "Đã đủ tiền"}
                        </>
                      )}
                    </p>
                  )}
                  {!isClosed ? (
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {(order.status === "awaiting_deposit" || balance.needsReview) && (() => {
                          const transferValid =
                            /^\d+$/.test(transfer) &&
                            Number(transfer) >= 1 &&
                            Number(transfer) <= 100_000_000;
                          const expectedDeposit = getOrderPriceNumber(order);
                          return (
                            <div className="flex flex-wrap items-end gap-2">
                              <label className="text-xs font-semibold text-[#685046]">
                                Số tiền VietQR thực nhận (VND)
                                <input
                                  type="number"
                                  min={1}
                                  max={100_000_000}
                                  step={1}
                                  placeholder={
                                    expectedDeposit > 0
                                      ? String(expectedDeposit)
                                      : "VD: 50000"
                                  }
                                  className="mt-1 block w-44 rounded-lg border border-[#F2E3C5] bg-[#FFFCF2] px-2.5 py-1.5 font-mono text-sm text-[#291B16] tabular-nums outline-none focus:border-[#176347] focus:bg-white disabled:opacity-60"
                                  disabled={isBusy}
                                  value={transfer}
                                  onChange={(event) =>
                                    setTransfers((prev) => ({
                                      ...prev,
                                      [order.id]: event.target.value,
                                    }))
                                  }
                                />
                              </label>
                              {expectedDeposit > 0 &&
                              !pendingPrice &&
                              transfer !== String(expectedDeposit) ? (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    setTransfers((prev) => ({
                                      ...prev,
                                      [order.id]: String(expectedDeposit),
                                    }))
                                  }
                                  className="select-none rounded-lg border border-[#F2E3C5] bg-white px-2.5 py-2 text-xs font-medium text-[#685046] hover:bg-[#FFFCF2] disabled:opacity-50"
                                >
                                  Điền {formatVnd(expectedDeposit)}
                                </button>
                              ) : null}
                              <button
                                type="button"
                                disabled={isBusy || pendingPrice || !transferValid}
                                onClick={() =>
                                  runOrderAction(order.id, {
                                    action: "confirm_deposit",
                                    depositAmountVnd: Number(transfer),
                                  })
                                }
                                className="select-none rounded-lg border border-[#BFE6C5] bg-[#D6EED9] px-3.5 py-2 text-xs font-semibold text-[#176347] hover:bg-[#D6EED9] disabled:opacity-50"
                              >
                                Xác nhận đã cọc
                                {transferValid
                                  ? ` ${formatVnd(Number(transfer))}`
                                  : ""}
                              </button>
                            </div>
                          );
                        })()}
                        {order.status === "awaiting_deposit" ? (
                          <>
                            <button
                              type="button"
                              disabled={isBusy || pendingPrice || needsPrice || balance.needsReview}
                              onClick={() =>
                                runOrderAction(order.id, {
                                  action: "start_printing",
                                  finalPriceVnd: getOrderPriceNumber(order),
                                  operatorNote: getOrderNoteValue(order) || null,
                                })
                              }
                              className="select-none rounded-lg bg-[#176347] px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#104632] disabled:opacity-50"
                            >
                              Bắt đầu in ngay (Khách tại quầy)
                            </button>
                          </>
                        ) : null}

                        {order.status === "queued" ? (
                          <button
                            type="button"
                            disabled={isBusy || pendingPrice || needsPrice || balance.needsReview}
                            onClick={() =>
                              runOrderAction(order.id, {
                                action: "start_printing",
                                finalPriceVnd: getOrderPriceNumber(order),
                                operatorNote: getOrderNoteValue(order) || null,
                              })
                            }
                            className="select-none rounded-lg bg-[#176347] px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#104632] disabled:opacity-50"
                          >
                            Bắt đầu in
                          </button>
                        ) : null}

                        {order.status === "printing" ? (
                          <button
                            type="button"
                            disabled={isBusy || pendingPrice || needsPrice || balance.needsReview}
                            onClick={() =>
                              runOrderAction(order.id, {
                                action: "mark_ready",
                                finalPriceVnd: getOrderPriceNumber(order),
                                operatorNote: getOrderNoteValue(order) || null,
                              })
                            }
                            className="select-none rounded-lg bg-[#176347] px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#104632] disabled:opacity-50"
                          >
                            Đã in xong · Lên bảng nhận
                          </button>
                        ) : null}

                        {order.status === "ready" && !balance.needsReview && !pendingPrice && !needsPrice && balance.dueVnd === 0 ? (
                          <button type="button" disabled={isBusy}
                            className="rounded-lg bg-[#176347] px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
                            onClick={() => runOrderAction(order.id, {
                              action: "mark_picked_up", paymentMethod: "vietqr",
                              expectedDepositVnd: order.depositAmountVnd ?? 0,
                              refundConfirmedVnd: balance.refundVnd,
                              finalPriceVnd: getOrderPriceNumber(order),
                            })}>
                            {balance.refundVnd ? "Đã hoàn VietQR " + formatVnd(balance.refundVnd) : "Không thu thêm"} · Giao đơn
                          </button>
                        ) : order.status === "ready" && !balance.needsReview ? (
                          <>
                            <button
                              type="button"
                              disabled={isBusy || pendingPrice || needsPrice || balance.needsReview}
                              onClick={() =>
                                runOrderAction(order.id, {
                                  action: "mark_picked_up",
                                  expectedDepositVnd: order.depositAmountVnd ?? 0,
                                  paymentMethod: "cash",
                                  finalPriceVnd: getOrderPriceNumber(order),
                                })
                              }
                              className="select-none rounded-lg bg-[#291B16] px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#291B16] disabled:opacity-50"
                            >
                              Đã thu Tiền mặt &amp; Giao đơn
                              {order.depositPaid && " · " + formatVnd(balance.dueVnd)}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy || pendingPrice || needsPrice || balance.needsReview}
                              onClick={() =>
                                runOrderAction(order.id, {
                                  action: "mark_picked_up",
                                  expectedDepositVnd: order.depositAmountVnd ?? 0,
                                  paymentMethod: "vietqr",
                                  finalPriceVnd: getOrderPriceNumber(order),
                                })
                              }
                              className="select-none rounded-lg bg-[#176347] px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-[#104632] disabled:opacity-50"
                            >
                              Đã thu VietQR &amp; Giao đơn
                              {order.depositPaid && " · " + formatVnd(balance.dueVnd)}
                            </button>
                          </>
                        ) : null}
                      </div>

                      {/* 2-step inline cancel */}
                      <div>
                        {cancelConfirmId !== order.id ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setCancelConfirmId(order.id)}
                            className="select-none rounded-lg border border-[#B9231B] bg-white px-3 py-1.5 text-xs font-medium text-[#AE1423] hover:bg-[#FFD9CB] disabled:opacity-50"
                          >
                            Hủy đơn
                          </button>
                        ) : (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                runOrderAction(order.id, {
                                  action: "cancel",
                                  operatorNote:
                                    getOrderNoteValue(order) || null,
                                })
                              }
                              className="select-none rounded-lg bg-[#AE1423] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#861B16]"
                            >
                              Xác nhận hủy
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setCancelConfirmId(null)}
                              className="select-none rounded-lg border border-[#F2E3C5] bg-white px-2.5 py-1.5 text-xs text-[#685046]"
                            >
                              Thôi
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {printTarget ? (
        <DirectPrintModal
          order={printTarget.order}
          job={printTarget.job}
          printers={queue.printers}
          agent={queue.printAgent}
          onClose={() => setPrintTarget(null)}
          onDispatched={() => {
            void refreshQueue();
          }}
        />
      ) : null}
    </div>
  );
}
