"use client";

import {
  Archive,
  Bell,
  BellOff,
  Check,
  CheckSquare,
  ClipboardList,
  Clock,
  Copy,
  FileText,
  Phone,
  Search,
  Square,
  Volume2,
  X,
} from "lucide-react";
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
  SIDES_LABELS,
  formatBytes,
} from "@/domain/labels";
import { formatVnd } from "@/domain/pricing";
import type { OrderStatus } from "@/domain/types";
import type { CounterOrderItem, CounterQueueData } from "@/server/counter";
import { CounterPushToggle } from "./CounterPushToggle";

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
  awaiting_deposit: "border-l-4 border-l-warning",
  queued: "border-l-4 border-l-line",
  printing: "border-l-4 border-l-accent",
  ready: "border-l-4 border-l-success",
  picked_up: "border-l-4 border-l-line",
  cancelled: "border-l-4 border-l-danger",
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

  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});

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

  useEffect(() => {
    const interval = setInterval(() => {
      if (!document.hidden) {
        void refreshQueue();
      }
    }, 5000);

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
  }, [refreshQueue]);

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
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setActionError(data.error ?? "Không thể cập nhật đơn hàng.");
      } else {
        setCancelConfirmId(null);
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
          <h1 className="text-heading font-semibold tracking-tight text-ink">
            Hàng đợi quầy in
          </h1>
          <p className="mt-0.5 text-xs text-muted">
            Tự động làm mới mỗi 5 giây · Giờ mở cửa: {queue.openingHoursText}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const nextMuted = !muted;
              setMuted(nextMuted);
              if (!nextMuted) playNewOrderChime();
            }}
            className={`inline-flex select-none items-center gap-1.5 rounded-control border px-3 py-1.5 text-xs font-medium transition-colors ${
              muted
                ? "border-line bg-paper text-muted"
                : "border-accent bg-accent-soft text-accent"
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
            className="inline-flex select-none items-center gap-1.5 rounded-control border border-control bg-surface px-3 py-1.5 text-xs font-medium text-muted hover:text-ink"
          >
            <Volume2 className="h-3.5 w-3.5" />
            <span>Thử chuông</span>
          </button>

          <CounterPushToggle />

          <button
            type="button"
            disabled={togglingOpen}
            onClick={toggleShopOpen}
            className={`select-none rounded-control border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              queue.isOpen
                ? "border-success bg-success-soft text-success hover:bg-success-soft"
                : "border-warning bg-warning-soft text-warning hover:bg-warning-soft"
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
          <div className="flex items-center gap-1 border border-line bg-subtle p-0.5">
            <button
              type="button"
              onClick={() => setTab("active")}
              className={`select-none px-3 py-1.5 text-xs font-bold transition-colors ${
                tab === "active"
                  ? "bg-accent text-inverse"
                  : "text-ink hover:bg-hover"
              }`}
            >
              Đang mở ({queue.activeOrders.length})
            </button>
            <button
              type="button"
              onClick={() => setTab("closed")}
              className={`select-none px-3 py-1.5 text-xs font-bold transition-colors ${
                tab === "closed"
                  ? "bg-accent text-inverse"
                  : "text-ink hover:bg-hover"
              }`}
            >
              Đã đóng hôm nay ({queue.closedTodayOrders.length})
            </button>
          </div>

          <div className="relative min-w-0 flex-1 sm:min-w-[240px] sm:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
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
              className="field w-full py-1.5 pr-12 pl-8.5 text-xs text-ink placeholder:text-muted"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Xóa tìm kiếm"
                className="absolute top-1/2 right-2 -translate-y-1/2 p-0.5 text-muted hover:bg-hover hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : (
              <kbd className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 border border-line bg-paper px-1.5 py-0.5 font-mono text-label font-bold text-ink">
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
                className={`action-sm select-none px-2.5 py-1 text-xs font-bold tabular-nums ${
                  filter === pill.id
                    ? "bg-accent text-inverse"
                    : "bg-surface text-ink hover:bg-hover"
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
          className="rounded-control border border-danger bg-danger-soft px-4 py-2.5 text-sm text-danger"
        >
          {actionError}
        </div>
      ) : null}

      {/* Order list */}
      {displayedOrders.length === 0 ? (
        <div className="paper-card px-6 py-12 text-center text-sm text-muted">
          {searchQuery.trim() ? (
            <div className="space-y-2">
              <p>
                Không tìm thấy đơn nào khớp với &ldquo;{searchQuery.trim()}&rdquo;.
              </p>
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="rounded-control border border-control bg-surface px-3 py-1.5 text-xs font-medium text-accent hover:bg-hover"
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
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3.5">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-display text-2xl font-bold tracking-tight text-brand tabular-nums">
                      {order.pickupCode}
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-ink">
                          {order.customerName}
                        </span>
                        <a
                          href={`tel:${order.customerPhone}`}
                          className="inline-flex items-center gap-1 font-mono text-xs text-accent hover:underline tabular-nums"
                        >
                          <Phone className="h-3 w-3" />
                          <span>{order.customerPhone}</span>
                        </a>
                        <button
                          type="button"
                          onClick={() =>
                            copyPhone(order.id, order.customerPhone)
                          }
                          className="inline-flex items-center gap-1 rounded-control border border-line bg-paper px-2 py-0.5 text-label text-muted hover:text-ink"
                        >
                          {copiedPhoneId === order.id ? (
                            <>
                              <Check className="h-3 w-3 text-success" />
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
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-xs text-muted tabular-nums">
                        <span>
                          Gửi lúc {formatTimeHhMm(order.createdAt)} ·{" "}
                          {order.jobs.length} mục in
                        </span>
                        {!isClosed && waitStatus.label ? (
                          <span
                            className={`inline-flex items-center gap-1 rounded-control border px-1.5 py-0.5 text-label ${
                              waitStatus.isOverdue
                                ? "border-warning bg-warning-soft font-semibold text-warning"
                                : "border-line bg-paper text-muted"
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
                            className={`rounded-control border px-1.5 py-0.5 text-label font-medium ${
                              printedCount === order.jobs.length
                                ? "border-success bg-success-soft text-success"
                                : "border-line bg-paper text-muted"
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
                      className={`border px-2 py-0.5 text-label font-bold ${
                        order.orderChannel === "direct"
                          ? "border-accent-ink bg-accent-soft text-accent-ink"
                          : "border-accent-hover bg-selected text-accent-ink"
                      }`}
                    >
                      {order.orderChannel === "direct"
                        ? "Tại quầy"
                        : "Đặt từ xa"}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyOrderSummary(order)}
                      className="action-sm inline-flex min-w-[122px] select-none items-center justify-center gap-1 bg-paper px-2.5 py-1 text-xs font-bold text-ink hover:bg-hover"
                    >
                      {copiedSummaryId === order.id ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-success" />
                          <span className="text-success">Đã chép</span>
                        </>
                      ) : (
                        <>
                          <ClipboardList className="h-3.5 w-3.5 text-muted" />
                          <span>Copy tóm tắt</span>
                        </>
                      )}
                    </button>
                    {order.depositPaid ? (
                      <span className="rounded-control border border-success bg-success-soft px-2.5 py-1 text-xs font-medium text-success">
                        Đã nhận cọc
                      </span>
                    ) : null}
                    {order.paymentMethod !== "none" ? (
                      <span className="rounded-control border border-line bg-paper px-2.5 py-1 text-xs font-medium text-ink">
                        {order.paymentMethod === "cash"
                          ? "Đã thu Tiền mặt"
                          : "Đã thu VietQR"}
                      </span>
                    ) : null}
                    <span
                      className={`rounded-control border px-2.5 py-1 text-xs font-semibold ${statusMeta.badgeClass}`}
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
                        className={`rounded-control border p-3.5 transition-colors ${
                          jobPrinted && !isClosed
                            ? "border-success bg-success-soft"
                            : "border-line bg-paper"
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
                                  className={`inline-flex select-none items-center gap-1 rounded-control border px-2 py-0.5 text-label font-medium transition-colors ${
                                    jobPrinted
                                      ? "border-success bg-success-soft text-success"
                                      : "border-line bg-surface text-muted hover:text-ink"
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
                              <p className="text-sm font-medium text-ink">
                                {idx + 1}.{" "}
                                {job.jobKind === "image_bundle"
                                  ? `Bộ ${job.originalFilenames.length} ảnh (${job.originalFilenames.join(", ")})`
                                  : job.originalFilenames[0]}{" "}
                                <span className="font-mono text-xs text-muted tabular-nums">
                                  ({formatBytes(job.totalSizeBytes)})
                                </span>
                              </p>
                            </div>

                          <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
                            <span className="rounded-control bg-ink px-2 py-0.5 font-mono font-semibold text-inverse tabular-nums">
                              {job.copies} BẢN
                            </span>
                            <span className="rounded-control border border-line bg-surface px-2 py-0.5 font-semibold text-ink">
                              {job.paperSize}
                            </span>
                            <span
                              className={`rounded-control border px-2 py-0.5 font-semibold ${
                                job.colorMode === "color"
                                  ? "border-warning bg-warning-soft text-warning"
                                  : "border-line bg-surface text-ink"
                              }`}
                            >
                              {(
                                COLOR_LABELS[job.colorMode] ?? job.colorMode
                              ).toUpperCase()}
                            </span>
                            <span className="rounded-control border border-line bg-surface px-2 py-0.5 font-semibold text-ink">
                              {(
                                SIDES_LABELS[job.sides] ?? job.sides
                              ).toUpperCase()}
                            </span>
                            {job.detectedPages !== null ? (
                              <span className="rounded-control border border-line bg-surface px-2 py-0.5 font-mono text-ink tabular-nums">
                                {job.detectedPages} trang
                              </span>
                            ) : (
                              <span className="rounded-control border border-warning bg-warning-soft px-2 py-0.5 text-warning">
                                Chưa rõ số trang
                              </span>
                            )}
                            {job.coverType !== "none" ? (
                              <span className="rounded-control border border-accent bg-accent-soft px-2 py-0.5 font-medium text-accent">
                                {COVER_LABELS[job.coverType] ?? job.coverType}
                              </span>
                            ) : null}
                            {job.finishing !== "none" ? (
                              <span className="rounded-control border border-accent bg-accent-soft px-2 py-0.5 font-semibold text-accent">
                                {FINISHING_LABELS[job.finishing] ??
                                  job.finishing}
                              </span>
                            ) : null}
                            {job.bindingGutter ? (
                              <span className="rounded-control border border-warning bg-warning-soft px-2 py-0.5 font-semibold text-warning">
                                Chừa lề đóng cuốn
                              </span>
                            ) : null}
                            {job.pagesPerSide === 2 ? (
                              <span className="rounded-control border border-line bg-surface px-2 py-0.5 font-medium text-ink">
                                2 trang/mặt
                              </span>
                            ) : null}
                            {job.pageRange !== "all" ? (
                              <span className="rounded-control border border-line bg-surface px-2 py-0.5 font-mono text-ink">
                                Trang: {job.pageRange}
                              </span>
                            ) : null}
                          </div>

                          {job.customerNote ? (
                            <p className="mt-2 border-l border-accent pl-2.5 text-xs text-ink">
                              <strong>Khách dặn:</strong> {job.customerNote}
                            </p>
                          ) : null}
                        </div>

                        {/* File action buttons */}
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          {order.filesPurgedAt ? (
                            <span className="text-xs text-muted">
                              Tệp đã tự động xóa sau 24h
                            </span>
                          ) : (
                            <>
                              {job.hasPrintPdf ? (
                                <a
                                  href={`/api/counter/orders/${order.id}/jobs/${job.id}/file?kind=print_pdf`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex select-none items-center gap-1.5 rounded-control bg-accent px-3 py-1.5 text-xs font-medium text-inverse hover:bg-accent-hover"
                                >
                                  <FileText className="h-3.5 w-3.5" />
                                  <span>
                                    {job.jobKind === "image_bundle"
                                      ? job.bindingGutter
                                        ? "Mở PDF gộp (đã chừa lề)"
                                        : "Mở PDF đã gộp"
                                      : job.bindingGutter
                                        ? "Mở PDF đã chừa lề"
                                        : "Mở in PDF"}
                                  </span>
                                </a>
                              ) : null}

                              {job.jobKind === "pdf" && job.bindingGutter ? (
                                <a
                                  href={`/api/counter/orders/${order.id}/jobs/${job.id}/file?kind=original&index=0`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex select-none items-center gap-1.5 rounded-control border border-control bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-hover"
                                >
                                  <FileText className="h-3.5 w-3.5" />
                                  <span>Tải PDF gốc</span>
                                </a>
                              ) : null}

                              {job.jobKind === "image_bundle" ? (
                                <a
                                  href={`/api/counter/orders/${order.id}/jobs/${job.id}/originals.zip`}
                                  className="inline-flex select-none items-center gap-1.5 rounded-control border border-control bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-hover"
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
                                      ? "inline-flex select-none items-center gap-1.5 rounded-control border border-control bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-hover"
                                      : "inline-flex select-none items-center gap-1.5 rounded-control bg-accent px-3 py-1.5 text-xs font-medium text-inverse hover:bg-accent-hover"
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
                <div className="mt-4 border-t border-line pt-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 sm:items-end">
                    <div className="sm:col-span-3">
                      <label className="block text-xs font-medium text-muted">
                        {order.isPriceEstimate
                          ? `Giá cuối (Tạm tính: ${formatVnd(order.estimatedPriceVnd)})`
                          : "Giá cuối (VND)"}
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={500}
                        disabled={isClosed || isBusy}
                        value={displayedPrice}
                        onChange={(e) =>
                          setPriceDrafts((prev) => ({
                            ...prev,
                            [order.id]: e.target.value,
                          }))
                        }
                        className="mt-1 w-full rounded-control border border-line bg-paper px-2.5 py-1.5 font-mono text-sm font-semibold text-ink tabular-nums focus:border-accent focus:bg-surface"
                      />
                    </div>

                    <div className="sm:col-span-7">
                      <label className="block text-xs font-medium text-muted">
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
                        className="mt-1 w-full rounded-control border border-line bg-paper px-2.5 py-1.5 text-sm text-ink focus:border-accent focus:bg-surface"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      {!isClosed ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            runOrderAction(order.id, {
                              action: "confirm_price",
                              finalPriceVnd: getOrderPriceNumber(order),
                              operatorNote: getOrderNoteValue(order) || null,
                            })
                          }
                          className="w-full select-none rounded-control border border-control bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-hover"
                        >
                          Lưu giá
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {!isClosed ? (
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {order.status === "awaiting_deposit" ? (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                runOrderAction(order.id, {
                                  action: "confirm_deposit",
                                })
                              }
                              className="select-none rounded-control border border-success bg-success-soft px-3.5 py-2 text-xs font-semibold text-success hover:bg-success-soft"
                            >
                              Xác nhận đã cọc
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                runOrderAction(order.id, {
                                  action: "start_printing",
                                  finalPriceVnd: getOrderPriceNumber(order),
                                  operatorNote: getOrderNoteValue(order) || null,
                                })
                              }
                              className="select-none rounded-control bg-accent px-3.5 py-2 text-xs font-semibold text-inverse hover:bg-accent-hover"
                            >
                              Bắt đầu in ngay (Khách tại quầy)
                            </button>
                          </>
                        ) : null}

                        {order.status === "queued" ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              runOrderAction(order.id, {
                                action: "start_printing",
                                finalPriceVnd: getOrderPriceNumber(order),
                                operatorNote: getOrderNoteValue(order) || null,
                              })
                            }
                            className="select-none rounded-control bg-accent px-3.5 py-2 text-xs font-semibold text-inverse hover:bg-accent-hover"
                          >
                            Bắt đầu in
                          </button>
                        ) : null}

                        {order.status === "printing" ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              runOrderAction(order.id, {
                                action: "mark_ready",
                                finalPriceVnd: getOrderPriceNumber(order),
                                operatorNote: getOrderNoteValue(order) || null,
                              })
                            }
                            className="select-none rounded-control bg-success px-3.5 py-2 text-xs font-semibold text-inverse hover:bg-success-hover"
                          >
                            Đã in xong · Lên bảng nhận
                          </button>
                        ) : null}

                        {order.status === "ready" ? (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                runOrderAction(order.id, {
                                  action: "mark_picked_up",
                                  paymentMethod: "cash",
                                  finalPriceVnd: getOrderPriceNumber(order),
                                })
                              }
                              className="select-none rounded-control bg-ink px-3.5 py-2 text-xs font-semibold text-inverse hover:bg-accent-hover"
                            >
                              Đã thu Tiền mặt &amp; Giao đơn
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                runOrderAction(order.id, {
                                  action: "mark_picked_up",
                                  paymentMethod: "vietqr",
                                  finalPriceVnd: getOrderPriceNumber(order),
                                })
                              }
                              className="select-none rounded-control bg-accent px-3.5 py-2 text-xs font-semibold text-inverse hover:bg-accent-hover"
                            >
                              Đã thu VietQR &amp; Giao đơn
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
                            className="select-none rounded-control border border-danger bg-surface px-3 py-1.5 text-xs font-medium text-danger hover:bg-danger-soft"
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
                              className="select-none rounded-control bg-danger px-3 py-1.5 text-xs font-medium text-inverse hover:bg-danger-hover"
                            >
                              Xác nhận hủy
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setCancelConfirmId(null)}
                              className="select-none rounded-control border border-line bg-surface px-2.5 py-1.5 text-xs text-muted"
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
    </div>
  );
}
