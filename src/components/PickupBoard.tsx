"use client";

import { CheckCircle2, Clock, Lock, Monitor, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { ORDER_STATUS_META } from "@/domain/labels";
import type {
  PickupBoardData,
  PublicBoardItem,
  RecentOwnOrderSummary,
} from "@/server/pickup-board";

interface PickupBoardProps {
  initialData: PickupBoardData;
  recentOwnOrders?: RecentOwnOrderSummary[];
  displayMode?: "sidebar" | "fullscreen";
}

const IN_PROGRESS_BADGE_LABELS: Record<
  "queued" | "awaiting_deposit" | "printing",
  { label: string; badgeClass: string }
> = {
  queued: {
    label: "Chờ xử lý",
    badgeClass: "border-line bg-subtle text-ink",
  },
  awaiting_deposit: {
    label: "Chờ cọc",
    badgeClass: "border-warning bg-warning-soft text-warning",
  },
  printing: {
    label: "Đang in",
    badgeClass: "border-accent-hover bg-selected text-accent-ink",
  },
};

export function PickupBoard({
  initialData,
  recentOwnOrders = [],
  displayMode = "sidebar",
}: PickupBoardProps) {
  const router = useRouter();
  const [board, setBoard] = useState<PickupBoardData>(initialData);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedItem, setSelectedItem] = useState<PublicBoardItem | null>(
    null,
  );
  const [phoneLast4, setPhoneLast4] = useState("");
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  const refreshBoard = useCallback(async () => {
    try {
      const res = await fetch("/api/pickup-board", { cache: "no-store" });
      if (res.ok) {
        const next = (await res.json()) as PickupBoardData;
        setBoard(next);
      }
    } catch {
      // Ignore transient polling error
    }
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      if (!document.hidden) {
        void refreshBoard();
      }
    }, 5000);

    function handleVisibility() {
      if (!document.hidden) {
        void refreshBoard();
      }
    }

    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [refreshBoard]);

  useEffect(() => {
    if (!selectedItem) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setSelectedItem(null);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedItem]);

  const totalActive = board.ready.length + board.inProgress.length;
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const matchesQuery = useCallback(
    (item: PublicBoardItem) => {
      if (!normalizedQuery) return true;
      return (
        item.pickupCode.toLowerCase().includes(normalizedQuery) ||
        item.maskedCustomerName.toLowerCase().includes(normalizedQuery) ||
        item.phoneLast3.toLowerCase().includes(normalizedQuery)
      );
    },
    [normalizedQuery],
  );

  const filteredReady = useMemo(
    () => board.ready.filter(matchesQuery),
    [board.ready, matchesQuery],
  );
  const filteredInProgress = useMemo(
    () => board.inProgress.filter(matchesQuery),
    [board.inProgress, matchesQuery],
  );

  function handleItemClick(item: PublicBoardItem) {
    if (item.isOwnOrder) {
      router.push(`/orders/${item.id}`);
      return;
    }
    setSelectedItem(item);
    setPhoneLast4("");
    setVerifyError(null);
  }

  async function handleVerifySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedItem || verifying) return;

    setVerifying(true);
    setVerifyError(null);
    try {
      const res = await fetch(`/api/orders/${selectedItem.id}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phoneLast4: phoneLast4.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setVerifyError(data.error ?? "4 số cuối chưa chính xác.");
        setVerifying(false);
        return;
      }
      const targetId = selectedItem.id;
      setSelectedItem(null);
      setVerifying(false);
      router.push(`/orders/${targetId}`);
    } catch {
      setVerifyError("Lỗi kết nối máy chủ.");
      setVerifying(false);
    }
  }

  const isFullscreen = displayMode === "fullscreen";
  const showSearch = displayMode === "sidebar" ? totalActive > 0 : totalActive > 5;

  return (
    <div className="space-y-4">
      <div className="surface-card p-panel">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
          <div>
            <h2
              className={`font-bold text-ink ${
                isFullscreen ? "text-xl" : "text-sm"
              }`}
            >
              Bảng theo dõi mã lấy đơn
            </h2>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
              <span className="h-2 w-2 border border-line bg-success" />
              <span>Cập nhật tự động · Bấm vào mã đơn để xem chi tiết</span>
            </p>
          </div>
          <span className="border border-line bg-subtle px-2.5 py-1 font-mono text-xs font-bold text-ink tabular-nums">
            {totalActive} đơn đang mở
          </span>
        </div>

        {showSearch ? (
          <div className="relative mt-3">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-muted" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm mã (#A12), tên hoặc 3 số cuối..."
              className="field w-full py-2 pr-3 pl-8 text-xs text-ink"
            />
          </div>
        ) : null}

        <div
          className={`mt-4 grid gap-4 ${
            isFullscreen ? "grid-cols-1 md:grid-cols-2" : "grid-cols-1"
          }`}
        >
          {/* Ready for Pickup */}
          <section className={isFullscreen ? "order-2" : "order-1"}>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-success">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Đã in xong · Mời nhận</span>
              </h3>
              <span className="font-mono text-xs font-semibold text-success tabular-nums">
                {filteredReady.length}
              </span>
            </div>

            {filteredReady.length === 0 ? (
              <div className="border border-dashed border-line bg-subtle px-3 py-5 text-center text-xs text-muted">
                Chưa có đơn nào chờ nhận.
              </div>
            ) : (
              <ul
                className={
                  isFullscreen ? "grid grid-cols-1 gap-3 sm:grid-cols-2" : "space-y-2"
                }
              >
                {filteredReady.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => handleItemClick(item)}
                      className={`action-sm flex w-full select-none items-center justify-between gap-3 bg-success-soft text-left hover:bg-success-soft ${
                        isFullscreen ? "p-4" : "px-3.5 py-2.5"
                      }`}
                    >
                      <div className="min-w-0">
                        <span
                          className={`font-display block font-bold text-success tabular-nums ${
                            isFullscreen ? "text-3xl" : "text-base"
                          }`}
                        >
                          {item.pickupCode}
                        </span>
                        <span className="mt-0.5 block truncate text-xs font-semibold text-ink">
                          {item.maskedCustomerName} · {item.phoneLast3}
                        </span>
                      </div>
                      <span className="shrink-0 font-mono text-xs font-bold text-success">
                        {item.isOwnOrder ? "Của bạn →" : "Mở →"}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* In Progress */}
          <section className={isFullscreen ? "order-1" : "order-2"}>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted">
                <Clock className="h-3.5 w-3.5" />
                <span>Đang xử lý</span>
              </h3>
              <span className="font-mono text-xs font-semibold text-muted tabular-nums">
                {filteredInProgress.length}
              </span>
            </div>

            {filteredInProgress.length === 0 ? (
              <div className="rounded-control border border-line bg-paper px-3 py-5 text-center text-xs text-muted">
                Hiện chưa có đơn nào trong hàng đợi.
              </div>
            ) : (
              <ul className="divide-y divide-line overflow-hidden rounded-control border border-line bg-paper">
                {filteredInProgress.map((item) => {
                  const statusInfo =
                    IN_PROGRESS_BADGE_LABELS[
                      item.status as "queued" | "awaiting_deposit" | "printing"
                    ];
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => handleItemClick(item)}
                        className={`flex w-full select-none items-center justify-between gap-2 bg-surface text-left transition-colors hover:bg-hover ${
                          isFullscreen ? "px-4 py-3.5" : "px-3.5 py-2.5"
                        }`}
                      >
                        <div className="min-w-0 truncate">
                          <span
                            className={`font-mono font-semibold text-ink tabular-nums ${
                              isFullscreen ? "text-2xl" : "text-sm"
                            }`}
                          >
                            {item.pickupCode}
                          </span>
                          <span className="ml-2.5 text-xs text-muted">
                            {item.maskedCustomerName} · {item.phoneLast3}
                          </span>
                          {item.isOwnOrder ? (
                            <span className="ml-2 rounded-control border border-accent bg-accent-soft px-1.5 py-0.5 text-label font-medium text-accent">
                              Của bạn
                            </span>
                          ) : null}
                        </div>
                        <span
                          className={`shrink-0 rounded-control border px-2 py-0.5 text-label font-medium ${statusInfo.badgeClass}`}
                        >
                          {statusInfo.label}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        {!isFullscreen ? (
          <div className="mt-4 border-t border-line pt-3 text-right">
            <Link
              href="/board"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-muted underline-offset-4 hover:text-ink hover:underline"
            >
              <Monitor className="h-3.5 w-3.5" />
              <span>Mở chế độ màn hình quầy →</span>
            </Link>
          </div>
        ) : null}
      </div>

      {/* Recent orders on this browser */}
      {!isFullscreen && recentOwnOrders.length > 0 ? (
        <div className="paper-card p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
            Đơn gần đây trên máy này
          </h3>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {recentOwnOrders.map((own) => (
              <Link
                key={own.id}
                href={`/orders/${own.id}`}
                className="flex items-center gap-2 rounded-control border border-line bg-paper px-2.5 py-1.5 text-xs transition-colors hover:border-accent hover:bg-surface"
              >
                <span className="font-mono font-semibold text-ink tabular-nums">
                  {own.pickupCode}
                </span>
                <span className="text-muted">
                  {ORDER_STATUS_META[own.status].label}
                </span>
              </Link>
            ))}
          </div>
        </div>
      ) : null}

      {/* Cross-device 4-digit phone verification modal */}
      {selectedItem ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="verify-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedItem(null);
            }
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/50 px-4"
        >
          <div className="paper-card w-full max-w-sm p-6">
            <div className="flex items-start justify-between gap-3 border-b border-line pb-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-control bg-accent-soft text-accent">
                  <Lock className="h-4 w-4" />
                </span>
                <div>
                  <h3
                    id="verify-modal-title"
                    className="font-mono text-xl font-semibold text-ink tabular-nums"
                  >
                    {selectedItem.pickupCode}
                  </h3>
                  <p className="text-xs text-muted">
                    {selectedItem.maskedCustomerName} · {selectedItem.phoneLast3}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                aria-label="Đóng"
                className="select-none rounded-control px-2 py-1 text-sm text-muted hover:bg-hover hover:text-ink"
              >
                ×
              </button>
            </div>

            <form onSubmit={handleVerifySubmit} className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="board-verify-last4"
                  className="block text-sm font-medium text-ink"
                >
                  Nhập 4 số cuối điện thoại để xem giá &amp; VietQR
                </label>
                <input
                  id="board-verify-last4"
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  autoFocus
                  required
                  value={phoneLast4}
                  onChange={(e) =>
                    setPhoneLast4(e.target.value.replace(/\D/g, ""))
                  }
                  placeholder="4567"
                  className="mt-1.5 w-full rounded-control border border-line bg-paper px-3 py-2.5 font-mono text-lg tracking-widest text-ink tabular-nums focus:border-accent focus:bg-surface"
                />
              </div>

              {verifyError ? (
                <div
                  role="alert"
                  className="rounded-control border border-danger bg-danger-soft px-3 py-2 text-xs text-danger"
                >
                  {verifyError}
                </div>
              ) : null}

              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={verifying || phoneLast4.length !== 4}
                  className="flex-1 select-none rounded-control bg-accent px-4 py-2 text-sm font-medium text-inverse hover:bg-accent-hover disabled:cursor-not-allowed"
                >
                  {verifying ? "Đang kiểm tra..." : "Mở chi tiết"}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedItem(null)}
                  className="select-none rounded-control border border-line bg-surface px-4 py-2 text-sm text-muted hover:text-ink"
                >
                  Đóng
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
