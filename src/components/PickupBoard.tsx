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
    badgeClass: "border-[#291B16] bg-[#FFF3D9] text-[#291B16]",
  },
  awaiting_deposit: {
    label: "Chờ cọc",
    badgeClass: "border-[#984500] bg-[#FFEDAB] text-[#875500]",
  },
  printing: {
    label: "Đang in",
    badgeClass: "border-[#861B16] bg-[#FFD9CB] text-[#861B16]",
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
      <div className="pixel-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#291B16] pb-3">
          <div>
            <h2
              className={`font-bold text-[#291B16] ${
                isFullscreen ? "text-xl" : "text-sm"
              }`}
            >
              Bảng theo dõi mã lấy đơn
            </h2>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-[#685046]">
              <span className="h-2 w-2 border border-[#291B16] bg-[#176347]" />
              <span>Cập nhật tự động · Bấm vào mã đơn để xem chi tiết</span>
            </p>
          </div>
          <span className="border-2 border-[#291B16] bg-[#FFEDAB] px-2.5 py-1 font-mono text-xs font-bold text-[#291B16] tabular-nums">
            {totalActive} đơn đang mở
          </span>
        </div>

        {showSearch ? (
          <div className="relative mt-3">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-[#685046]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm mã (#A12), tên hoặc 3 số cuối..."
              className="pixel-inset w-full py-2 pr-3 pl-8 text-xs text-[#291B16] outline-none"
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
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#176347]">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Đã in xong · Mời nhận</span>
              </h3>
              <span className="font-mono text-xs font-semibold text-[#176347] tabular-nums">
                {filteredReady.length}
              </span>
            </div>

            {filteredReady.length === 0 ? (
              <div className="border-2 border-dashed border-[#291B16]/35 bg-[#FFF3D9] px-3 py-5 text-center text-xs text-[#685046]">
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
                      className={`pixel-btn-sm flex w-full select-none items-center justify-between gap-3 bg-[#D6EED9] text-left hover:bg-[#BFE6C5] ${
                        isFullscreen ? "p-4" : "px-3.5 py-2.5"
                      }`}
                    >
                      <div className="min-w-0">
                        <span
                          className={`font-pixel block font-bold text-[#104632] tabular-nums ${
                            isFullscreen ? "text-3xl" : "text-base"
                          }`}
                        >
                          {item.pickupCode}
                        </span>
                        <span className="mt-0.5 block truncate text-xs font-semibold text-[#291B16]">
                          {item.maskedCustomerName} · {item.phoneLast3}
                        </span>
                      </div>
                      <span className="shrink-0 font-mono text-xs font-bold text-[#104632]">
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
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#685046]">
                <Clock className="h-3.5 w-3.5" />
                <span>Đang xử lý</span>
              </h3>
              <span className="font-mono text-xs font-semibold text-[#685046] tabular-nums">
                {filteredInProgress.length}
              </span>
            </div>

            {filteredInProgress.length === 0 ? (
              <div className="border-2 border-dashed border-[#291B16]/35 bg-[#FFF3D9] px-3 py-5 text-center text-xs text-[#685046]">
                Hiện chưa có đơn nào trong hàng đợi.
              </div>
            ) : (
              <ul className="divide-y-2 divide-[#291B16]/15 border-2 border-[#291B16] bg-[#FFF3D9]">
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
                        className={`flex w-full select-none items-center justify-between gap-2 bg-[#FFFCF2] text-left transition-colors hover:bg-[#FFF3D9] ${
                          isFullscreen ? "px-4 py-3.5" : "px-3.5 py-2.5"
                        }`}
                      >
                        <div className="min-w-0 truncate">
                          <span
                            className={`font-pixel font-bold text-[#B9231B] tabular-nums ${
                              isFullscreen ? "text-2xl" : "text-sm"
                            }`}
                          >
                            {item.pickupCode}
                          </span>
                          <span className="ml-2.5 text-xs text-[#685046]">
                            {item.maskedCustomerName} · {item.phoneLast3}
                          </span>
                          {item.isOwnOrder ? (
                            <span className="ml-2 border border-[#176347] bg-[#D6EED9] px-1.5 py-0.5 text-[10px] font-bold text-[#104632]">
                              Của bạn
                            </span>
                          ) : null}
                        </div>
                        <span
                          className={`shrink-0 border-2 px-2 py-0.5 text-[11px] font-bold ${statusInfo.badgeClass}`}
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
          <div className="mt-4 border-t-2 border-dashed border-[#291B16]/25 pt-3 text-right">
            <Link
              href="/board"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#176347] underline-offset-4 hover:text-[#104632] hover:underline"
            >
              <Monitor className="h-3.5 w-3.5" />
              <span>Mở chế độ màn hình quầy →</span>
            </Link>
          </div>
        ) : null}
      </div>

      {/* Recent orders on this browser */}
      {!isFullscreen && recentOwnOrders.length > 0 ? (
        <div className="pixel-card p-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#685046]">
            Đơn gần đây trên máy này
          </h3>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {recentOwnOrders.map((own) => (
              <Link
                key={own.id}
                href={`/orders/${own.id}`}
                className="pixel-btn-sm flex items-center gap-2 bg-[#FFF3D9] px-2.5 py-1.5 text-xs hover:bg-[#FFEDAB]"
              >
                <span className="font-pixel font-bold text-[#B9231B] tabular-nums">
                  {own.pickupCode}
                </span>
                <span className="text-[#685046]">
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#291B16]/50 px-4"
        >
          <div className="pixel-card w-full max-w-sm p-6">
            <div className="flex items-start justify-between gap-3 border-b-2 border-[#291B16] pb-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center border-2 border-[#291B16] bg-[#B9231B] text-[#FFC83D]">
                  <Lock className="h-4 w-4" />
                </span>
                <div>
                  <h3
                    id="verify-modal-title"
                    className="font-pixel text-xl font-bold text-[#B9231B] tabular-nums"
                  >
                    {selectedItem.pickupCode}
                  </h3>
                  <p className="text-xs text-[#685046]">
                    {selectedItem.maskedCustomerName} · {selectedItem.phoneLast3}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                aria-label="Đóng"
                className="select-none border-2 border-[#291B16] bg-[#FFF3D9] px-2 py-0.5 text-sm font-bold text-[#291B16] hover:bg-[#F2E3C5]"
              >
                ×
              </button>
            </div>

            <form onSubmit={handleVerifySubmit} className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="board-verify-last4"
                  className="block text-sm font-semibold text-[#291B16]"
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
                  className="pixel-inset mt-1.5 w-full px-3 py-2.5 font-mono text-lg tracking-widest text-[#291B16] tabular-nums outline-none"
                />
              </div>

              {verifyError ? (
                <div
                  role="alert"
                  className="border-2 border-[#AE1423] bg-[#FFD9CB] px-3 py-2 text-xs font-medium text-[#861B16]"
                >
                  {verifyError}
                </div>
              ) : null}

              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={verifying || phoneLast4.length !== 4}
                  className="pixel-btn flex-1 select-none bg-[#B9231B] px-4 py-2 text-sm font-bold text-[#FFFCF2] hover:bg-[#861B16] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {verifying ? "Đang kiểm tra..." : "Mở chi tiết"}
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedItem(null)}
                  className="pixel-btn-sm select-none bg-[#FFFCF2] px-4 py-2 text-sm font-semibold text-[#291B16] hover:bg-[#FFF3D9]"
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
