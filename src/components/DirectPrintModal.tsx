"use client";

import {
  AlertTriangle,
  Check,
  Loader2,
  Printer,
  Settings,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  formatDispatchJobSettingsSummary,
  normalizeSumatraPageRange,
  recommendPrinterForJob,
  type AgentOnlineStatus,
  type PrinterOption,
} from "@/domain/print-dispatch";
import type { ColorMode, PaperSize, SidesMode } from "@/domain/types";
import type { CounterJobItem, CounterOrderItem } from "@/server/counter";

interface DirectPrintModalProps {
  order: CounterOrderItem;
  job: CounterJobItem;
  printers: PrinterOption[];
  agent: AgentOnlineStatus;
  onClose: () => void;
  onDispatched: () => void;
}

function formatShortTime(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleTimeString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Ho_Chi_Minh",
  });
}

export function DirectPrintModal({
  order,
  job,
  printers,
  agent,
  onClose,
  onDispatched,
}: DirectPrintModalProps) {
  const enabledPrinters = useMemo(
    () => printers.filter((p) => p.isEnabled && !p.isHidden),
    [printers],
  );

  const recommended = useMemo(
    () =>
      recommendPrinterForJob(enabledPrinters, {
        colorMode: (job.colorMode === "color" ? "color" : "bw") as ColorMode,
        paperSize: (job.paperSize === "A3" || job.paperSize === "A5"
          ? job.paperSize
          : "A4") as PaperSize,
        sides: (job.sides === "simplex" ? "simplex" : "duplex") as SidesMode,
      }),
    [enabledPrinters, job.colorMode, job.paperSize, job.sides],
  );

  const [selectedPrinterId, setSelectedPrinterId] = useState<string>(
    recommended?.id ?? "",
  );
  const [copies, setCopies] = useState<number>(Math.max(1, job.copies));
  const [pageRange, setPageRange] = useState<string>(job.pageRange || "all");
  const [startOrderPrinting, setStartOrderPrinting] = useState<boolean>(
    order.status === "queued",
  );
  const [confirmReprint, setConfirmReprint] = useState<boolean>(false);
  const [allowColorPrinterForBw, setAllowColorPrinterForBw] =
    useState<boolean>(false);
  const [submitting, setSubmitting] = useState(false);
  const [cancellingPending, setCancellingPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedPrinter = useMemo(
    () => enabledPrinters.find((p) => p.id === selectedPrinterId) ?? null,
    [enabledPrinters, selectedPrinterId],
  );

  const latestDispatch = job.latestDispatch ?? null;
  const hasActiveDispatch =
    latestDispatch?.status === "pending" ||
    latestDispatch?.status === "printing";
  const needsReprintConfirmation =
    latestDispatch?.status === "completed" ||
    latestDispatch?.status === "unknown";

  const pendingPrice =
    order.finalPriceVnd === null &&
    order.jobs.some((j) => j.detectedPages === null);

  const pageRangeValidation = useMemo(
    () => normalizeSumatraPageRange(pageRange),
    [pageRange],
  );

  const getPrinterHardBlockReason = (printer: PrinterOption): string | null => {
    if (job.colorMode === "color" && printer.capability !== "color") {
      return "Máy đen trắng (không in được đơn màu)";
    }
    if (job.paperSize === "A3" && !printer.supportsA3) {
      return "Không hỗ trợ khổ A3";
    }
    return null;
  };

  const selectedHardBlock = selectedPrinter
    ? getPrinterHardBlockReason(selectedPrinter)
    : null;

  const needsColorForBwConfirmation = Boolean(
    selectedPrinter &&
      job.colorMode === "bw" &&
      selectedPrinter.capability === "color",
  );

  const colorMismatchWarning = needsColorForBwConfirmation
    ? "Đơn này là Đen trắng nhưng bạn đang chọn MÁY IN MÀU (chi phí mực cao hơn)."
    : null;

  const partialDuplexWarning =
    pageRange.trim().toLowerCase() !== "all" &&
    pageRange.trim() !== (job.pageRange || "all").trim() &&
    (job.sides === "duplex" || job.pagesPerSide === 2)
      ? "Lưu ý: Thay đổi khoảng trang khi in 2 mặt hoặc 2 trang/mặt có thể làm lệch ghép mặt trước/sau."
      : null;

  const displayName =
    job.jobKind === "image_bundle"
      ? `Bộ ${job.originalFilenames.length} ảnh`
      : job.originalFilenames[0] ?? "Tệp PDF";

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA") {
        return;
      }
      const digit = Number(event.key);
      if (
        Number.isInteger(digit) &&
        digit >= 1 &&
        digit <= enabledPrinters.length
      ) {
        const candidate = enabledPrinters[digit - 1];
        if (!getPrinterHardBlockReason(candidate)) {
          event.preventDefault();
          setSelectedPrinterId(candidate.id);
          setAllowColorPrinterForBw(false);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabledPrinters, onClose]);

  async function handleCancelActivePending() {
    if (!latestDispatch || latestDispatch.status !== "pending") return;
    setCancellingPending(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/counter/print-dispatches/${latestDispatch.id}`,
        { method: "DELETE" },
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Không thể hủy lệnh in đang chờ.");
        return;
      }
      onDispatched();
      onClose();
    } catch {
      setError("Lỗi kết nối khi hủy lệnh in.");
    } finally {
      setCancellingPending(false);
    }
  }

  async function handleSubmit() {
    if (!selectedPrinter || submitting || hasActiveDispatch || pendingPrice) {
      return;
    }
    if (needsReprintConfirmation && !confirmReprint) {
      setError("Vui lòng tích xác nhận in lại trước khi gửi lệnh.");
      return;
    }
    if (!pageRangeValidation.valid) {
      setError(pageRangeValidation.error);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/counter/print-dispatches", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: order.id,
          jobId: job.id,
          printerId: selectedPrinter.id,
          copies,
          pageRange: pageRange.trim() || "all",
          startOrderPrinting,
          confirmReprint: needsReprintConfirmation ? confirmReprint : false,
          allowColorPrinterForBw: needsColorForBwConfirmation
            ? allowColorPrinterForBw
            : false,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Không thể gửi lệnh in.");
        return;
      }
      onDispatched();
      onClose();
    } catch {
      setError("Lỗi kết nối máy chủ khi gửi lệnh in.");
    } finally {
      setSubmitting(false);
    }
  }

  const canSubmit =
    Boolean(selectedPrinter) &&
    !selectedHardBlock &&
    !submitting &&
    !hasActiveDispatch &&
    !pendingPrice &&
    pageRangeValidation.valid &&
    (!needsReprintConfirmation || confirmReprint) &&
    (!needsColorForBwConfirmation || allowColorPrinterForBw);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="direct-print-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="paper-card max-h-[90vh] w-full max-w-lg overflow-y-auto p-5">
        <div className="flex items-start justify-between gap-3 border-b border-[#F2E3C5] pb-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="rounded bg-[#291B16] px-2 py-0.5 font-mono text-xs font-bold text-[#FFC83D]">
                {order.pickupCode}
              </span>
              <h2
                id="direct-print-title"
                className="text-base font-bold text-[#291B16]"
              >
                {needsReprintConfirmation
                  ? "Xác nhận in lại & chọn máy in"
                  : "Chọn máy in để in ngay"}
              </h2>
            </div>
            <p className="mt-1 text-xs font-medium text-[#291B16]">
              {displayName}
            </p>
            <p className="mt-0.5 text-xs text-[#685046]">
              {formatDispatchJobSettingsSummary({
                copies,
                paperSize: job.paperSize,
                sides: job.sides,
                colorMode: job.colorMode,
                paperOrientation: job.paperOrientation,
                pageRange,
                pagesPerSide: job.pagesPerSide,
              })}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="rounded-lg p-1 text-[#685046] hover:bg-[#FFF3D9] hover:text-[#291B16]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Agent connection indicator */}
        <div
          className={`mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
            agent.online
              ? "border-[#BFE6C5] bg-[#D6EED9] text-[#176347]"
              : "border-[#FFC83D] bg-[#FFEDAB] text-[#984500]"
          }`}
        >
          <span className="inline-flex items-center gap-1.5 font-medium">
            {agent.online ? (
              <>
                <Wifi className="h-3.5 w-3.5" />
                <span>
                  Print Agent đang trực tuyến
                  {agent.host ? ` (${agent.host})` : ""}
                </span>
              </>
            ) : (
              <>
                <WifiOff className="h-3.5 w-3.5" />
                <span>
                  {agent.configured
                    ? "Print Agent trên máy quầy đang ngoại tuyến — lệnh gửi sẽ chờ khi máy bật lại."
                    : "Chưa kết nối Print Agent trên máy tính quầy."}
                </span>
              </>
            )}
          </span>
          <Link
            href="/counter/settings#printers"
            className="inline-flex items-center gap-1 font-semibold underline hover:no-underline"
          >
            <Settings className="h-3 w-3" />
            <span>Cài đặt máy in</span>
          </Link>
        </div>

        {/* Guard notices */}
        {pendingPrice ? (
          <div className="mt-3 rounded-lg border border-[#F5C2C0] bg-[#FCE8E6] px-3 py-2 text-xs font-medium text-[#861B16]">
            Đơn này chưa rõ số trang và chưa chốt giá cuối. Hãy kiểm tra tệp và
            bấm &ldquo;Lưu giá&rdquo; trước khi gửi lệnh in.
          </div>
        ) : null}

        {order.status === "awaiting_deposit" ? (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-[#FFC83D] bg-[#FFEDAB] px-3 py-2 text-xs font-medium text-[#984500]">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Đơn này đang <strong>chờ xác nhận cọc</strong>. Chỉ gửi in nếu
              khách đang đứng tại quầy hoặc đã xác nhận thanh toán.
            </span>
          </div>
        ) : null}

        {hasActiveDispatch && latestDispatch ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#FFC83D] bg-[#FFEDAB] px-3 py-2.5 text-xs text-[#984500]">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>
                {latestDispatch.status === "pending"
                  ? `Đang có lệnh chờ trên ${latestDispatch.printerDisplayName}. Hủy lệnh cũ nếu muốn đổi máy.`
                  : `Đang đẩy lệnh sang ${latestDispatch.printerDisplayName}. Chờ hoàn tất để tránh in trùng.`}
              </span>
            </span>
            {latestDispatch.status === "pending" ? (
              <button
                type="button"
                disabled={cancellingPending}
                onClick={() => void handleCancelActivePending()}
                className="rounded-md bg-[#984500] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#773500] disabled:opacity-50"
              >
                {cancellingPending ? "Đang hủy..." : "Hủy lệnh đang chờ"}
              </button>
            ) : null}
          </div>
        ) : null}

        {needsReprintConfirmation && latestDispatch ? (
          <div
            className={`mt-3 rounded-lg border px-3 py-2.5 text-xs ${
              latestDispatch.status === "unknown"
                ? "border-[#F5C2C0] bg-[#FCE8E6] text-[#861B16]"
                : "border-[#FFC83D] bg-[#FFEDAB] text-[#984500]"
            }`}
          >
            <p className="font-semibold">
              {latestDispatch.status === "unknown"
                ? `Lần gửi trước lúc ${formatShortTime(latestDispatch.createdAt)} tới ${latestDispatch.printerDisplayName} chưa rõ kết quả.`
                : `Tệp này đã gửi tới ${latestDispatch.printerDisplayName} lúc ${formatShortTime(latestDispatch.createdAt)} (${latestDispatch.copies} bản).`}
            </p>
            <p className="mt-0.5">
              {latestDispatch.status === "unknown"
                ? "Hãy kiểm tra trực tiếp khay giấy máy in xem đã ra giấy chưa để tránh in đúp."
                : "Nếu bị kẹt giấy giữa chừng, bạn có thể nhập lại khoảng trang cần in bù ở bên dưới."}
            </p>
            <label className="mt-2 flex cursor-pointer items-center gap-2 font-bold">
              <input
                type="checkbox"
                checked={confirmReprint}
                onChange={(e) => setConfirmReprint(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#176347]"
              />
              <span>Tôi đã kiểm tra máy in và xác nhận muốn in lại</span>
            </label>
          </div>
        ) : null}

        {/* Printer selection cards */}
        <div className="mt-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#685046]">
              Chọn máy in đích (phím 1–{Math.max(1, enabledPrinters.length)} để
              chọn nhanh)
            </span>
          </div>

          {enabledPrinters.length === 0 ? (
            <div className="mt-2 rounded-xl border border-dashed border-[#D9C7AA] bg-[#FFFCF2] p-4 text-center text-xs text-[#685046]">
              <p className="font-medium text-[#291B16]">
                Chưa có máy in nào được thiết lập.
              </p>
              <p className="mt-1">
                Chạy Print Agent trên máy tính quầy để tự nhận máy in Windows,
                hoặc thêm thủ công trong mục{" "}
                <Link
                  href="/counter/settings#printers"
                  className="font-semibold text-[#176347] underline"
                >
                  Cài đặt máy in
                </Link>
                .
              </p>
            </div>
          ) : (
            <div className="mt-2 space-y-2">
              {enabledPrinters.map((printer, index) => {
                const isSelected = printer.id === selectedPrinterId;
                const isRecommended = recommended?.id === printer.id;
                const blockReason = getPrinterHardBlockReason(printer);
                const loadLabel =
                  printer.pendingJobsCount > 0
                    ? `Đang chờ ${printer.pendingJobsCount} lệnh (~${printer.pendingSheetsEstimate} tờ)`
                    : printer.spoolerQueueCount > 0
                      ? `Hàng đợi Windows: ${printer.spoolerQueueCount}`
                      : "Đang rảnh";
                return (
                  <button
                    key={printer.id}
                    type="button"
                    disabled={hasActiveDispatch || Boolean(blockReason)}
                    onClick={() => {
                      setSelectedPrinterId(printer.id);
                      setAllowColorPrinterForBw(false);
                    }}
                    className={`flex w-full items-center justify-between gap-3 rounded-xl border-2 p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                      isSelected
                        ? "border-[#176347] bg-[#D6EED9]/50"
                        : "border-[#F2E3C5] bg-[#FFFCF2] hover:bg-[#FFF3D9]"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-[#291B16] font-mono text-[11px] font-bold text-white">
                          {index + 1}
                        </span>
                        <span className="text-sm font-bold text-[#291B16]">
                          {printer.displayName}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                            printer.capability === "color"
                              ? "border border-[#FFC83D] bg-[#FFEDAB] text-[#984500]"
                              : "border border-[#D9C7AA] bg-white text-[#291B16]"
                          }`}
                        >
                          {printer.capability === "color"
                            ? "In màu"
                            : "Đen trắng"}
                        </span>
                        {printer.supportsA3 ? (
                          <span className="rounded border border-[#F2E3C5] bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#685046]">
                            A3/A4
                          </span>
                        ) : null}
                        {isRecommended ? (
                          <span className="rounded bg-[#176347] px-1.5 py-0.5 text-[10px] font-bold text-white">
                            Gợi ý
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 truncate font-mono text-[11px] text-[#685046]">
                        {blockReason
                          ? blockReason
                          : `${printer.systemName} · ${loadLabel}`}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          printer.isOnline
                            ? "bg-[#D6EED9] text-[#176347]"
                            : "bg-[#F2E3C5] text-[#685046]"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            printer.isOnline ? "bg-[#176347]" : "bg-[#685046]"
                          }`}
                        />
                        {printer.isOnline ? "Sẵn sàng" : "Ngoại tuyến"}
                      </span>
                      {isSelected ? (
                        <Check className="h-4 w-4 text-[#176347]" />
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {enabledPrinters.length > 0 && !recommended && !selectedPrinter ? (
            <p className="mt-2 text-xs font-medium text-[#984500]">
              Chưa có máy in phù hợp sẵn sàng cho cấu hình đơn này (
              {job.colorMode === "color" ? "In màu" : "Đen trắng"}{" "}
              {job.paperSize}). Hãy bấm chọn thủ công 1 máy ở trên nếu bạn vẫn
              muốn in.
            </p>
          ) : null}
        </div>

        {/* Quick adjustments (copies + partial reprint pageRange + order status) */}
        {enabledPrinters.length > 0 && !hasActiveDispatch ? (
          <div className="mt-4 space-y-2.5 rounded-xl border border-[#F2E3C5] bg-[#FFFCF2] px-3 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 font-medium text-[#291B16]">
                <span>Số bản:</span>
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={copies}
                  onChange={(e) =>
                    setCopies(
                      Math.max(1, Math.min(999, Number(e.target.value) || 1)),
                    )
                  }
                  className="w-16 rounded-lg border border-[#D9C7AA] bg-white px-2 py-1 text-center font-mono font-bold text-[#291B16]"
                />
              </label>

              <label className="flex flex-1 items-center gap-2 font-medium text-[#291B16]">
                <span className="shrink-0">Khoảng trang:</span>
                <input
                  type="text"
                  value={pageRange}
                  onChange={(e) => setPageRange(e.target.value)}
                  placeholder="all hoặc 1-5, 8"
                  className="min-w-[120px] flex-1 rounded-lg border border-[#D9C7AA] bg-white px-2.5 py-1 font-mono text-xs text-[#291B16]"
                />
              </label>
            </div>

            {order.status === "queued" ? (
              <label className="flex cursor-pointer items-center gap-2 text-[#291B16]">
                <input
                  type="checkbox"
                  checked={startOrderPrinting}
                  onChange={(e) => setStartOrderPrinting(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#176347]"
                />
                <span>Tự chuyển đơn sang Đang in</span>
              </label>
            ) : null}
          </div>
        ) : null}

        {/* Warnings */}
        {colorMismatchWarning ||
        partialDuplexWarning ||
        !pageRangeValidation.valid ? (
          <div className="mt-3 space-y-1.5 rounded-lg border border-[#FFC83D] bg-[#FFEDAB] px-3 py-2 text-xs text-[#984500]">
            {!pageRangeValidation.valid ? (
              <p className="flex items-center gap-1.5 font-semibold text-[#861B16]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{pageRangeValidation.error}</span>
              </p>
            ) : null}
            {colorMismatchWarning ? (
              <div className="space-y-1.5">
                <p className="flex items-center gap-1.5 font-medium">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{colorMismatchWarning}</span>
                </p>
                <label className="flex cursor-pointer items-center gap-2 font-bold">
                  <input
                    type="checkbox"
                    checked={allowColorPrinterForBw}
                    onChange={(e) => setAllowColorPrinterForBw(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#176347]"
                  />
                  <span>Xác nhận in đơn đen trắng trên máy màu</span>
                </label>
              </div>
            ) : null}
            {partialDuplexWarning ? (
              <p className="flex items-center gap-1.5 font-medium">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{partialDuplexWarning}</span>
              </p>
            ) : null}
          </div>
        ) : null}

        {error ? (
          <p
            role="alert"
            className="mt-3 rounded-lg border border-[#F5C2C0] bg-[#FCE8E6] px-3 py-2 text-xs font-medium text-[#861B16]"
          >
            {error}
          </p>
        ) : null}

        {/* Actions */}
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-[#F2E3C5] pt-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#F2E3C5] bg-white px-3.5 py-2 text-xs font-semibold text-[#291B16] hover:bg-[#FFF3D9]"
          >
            Đóng
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => void handleSubmit()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#176347] px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#104632] disabled:opacity-50"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>
              {submitting
                ? "Đang gửi lệnh..."
                : selectedPrinter
                  ? needsReprintConfirmation
                    ? `In lại trên ${selectedPrinter.displayName}`
                    : `Gửi in tới ${selectedPrinter.displayName}`
                  : "Chọn máy in ở trên"}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
