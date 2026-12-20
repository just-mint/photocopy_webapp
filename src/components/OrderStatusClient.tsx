"use client";

import {
  Check,
  Clock,
  Copy,
  Lock,
  PackageCheck,
  Printer,
  QrCode,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import {
  COLOR_LABELS,
  COVER_LABELS,
  FINISHING_LABELS,
  ORDER_STATUS_META,
  ORIENTATION_LABELS,
  SIDES_LABELS,
} from "@/domain/labels";
import { formatVnd } from "@/domain/pricing";
import type { OrderStatus } from "@/domain/types";
import type { AuthorizedOrderDetails } from "@/server/orders";
import { OrderFeedback } from "./OrderFeedback";
import { CustomerPushPrompt } from "./CustomerPushPrompt";

export type OrderPageProps =
  | {
      authorized: true;
      data: AuthorizedOrderDetails;
      canSubmitFeedback?: boolean;
    }
  | {
      authorized: false;
      orderId: string;
      pickupCode: string;
      maskedCustomerName: string;
      phoneLast3: string;
    };

const ACTIVE_STATUSES = new Set<OrderStatus>([
  "queued",
  "awaiting_deposit",
  "printing",
  "ready",
]);

function getStepIndex(status: OrderStatus): number {
  switch (status) {
    case "queued":
    case "awaiting_deposit":
      return 1;
    case "printing":
      return 2;
    case "ready":
      return 3;
    case "picked_up":
      return 4;
    default:
      return 0;
  }
}

export function OrderStatusClient(props: OrderPageProps) {
  const router = useRouter();
  const [phoneLast4, setPhoneLast4] = useState("");
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  const [details, setDetails] = useState<AuthorizedOrderDetails | null>(
    props.authorized ? props.data : null,
  );
  const [paymentStale, setPaymentStale] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  useEffect(() => {
    if (props.authorized) {
      setDetails(props.data);
    }
  }, [props]);

  const currentStatus = details?.order.status;
  const orderId = details?.order.id;

  useEffect(() => {
    if (!orderId || !currentStatus || !ACTIVE_STATUSES.has(currentStatus)) {
      return;
    }
    let latest = 0;
    const fetchLatest = async () => {
      const request = ++latest;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4500);
      try {
        const res = await fetch(`/api/orders/${orderId}`, {
          cache: "no-store", signal: controller.signal,
        });
        if (!res.ok) throw new Error("Order refresh failed");
        const fresh = (await res.json()) as AuthorizedOrderDetails;
        if (request !== latest) return;
        setDetails(fresh);
        setPaymentStale(false);
      } catch {
        if (request === latest) setPaymentStale(true);
      } finally {
        clearTimeout(timeout);
      }
    };

    const timer = setInterval(() => {
      void fetchLatest();
    }, 5000);

    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === "PHOTOCOPY115_PUSH") {
        void fetchLatest();
      }
    };
    const sw = typeof navigator !== "undefined" ? navigator.serviceWorker : null;
    sw?.addEventListener("message", onSwMessage);

    return () => {
      latest++;
      clearInterval(timer);
      sw?.removeEventListener("message", onSwMessage);
    };
  }, [orderId, currentStatus]);

  async function handleVerify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (props.authorized || verifying) return;

    setVerifying(true);
    setVerifyError(null);

    try {
      const res = await fetch(`/api/orders/${props.orderId}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phoneLast4: phoneLast4.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setVerifyError(data.error ?? "Xác nhận thất bại.");
        setVerifying(false);
        return;
      }
      window.location.reload();
    } catch {
      setVerifyError("Lỗi kết nối máy chủ.");
      setVerifying(false);
    }
  }

  async function handleCancel() {
    if (!details || cancelling) return;
    setCancelling(true);
    setCancelError(null);
    try {
      const res = await fetch(`/api/orders/${details.order.id}/cancel`, {
        method: "POST",
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setCancelError(body.error ?? "Không thể hủy đơn lúc này.");
        setCancelling(false);
        setConfirmingCancel(false);
        return;
      }
      const freshRes = await fetch(`/api/orders/${details.order.id}`, {
        cache: "no-store",
      });
      if (freshRes.ok) {
        setDetails((await freshRes.json()) as AuthorizedOrderDetails);
      }
      setConfirmingCancel(false);
      setCancelling(false);
      router.refresh();
    } catch {
      setCancelError("Lỗi kết nối khi hủy đơn.");
      setCancelling(false);
    }
  }

  async function copyText(field: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  if (!props.authorized || !details) {
    const maskedCode = !props.authorized ? props.pickupCode : "";
    const maskedName = !props.authorized ? props.maskedCustomerName : "";
    const maskedTail = !props.authorized ? props.phoneLast3 : "";

    return (
      <main className="mx-auto max-w-md px-4 py-12">
        <div className="paper-card p-6">
          <div className="flex items-center gap-3 border-b border-[#E6E2DA] pb-4">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EFF6FF] text-[#1E40AF]">
              <Lock className="h-5 w-5" />
            </span>
            <div>
              <p className="font-mono text-2xl font-semibold text-[#18181B] tabular-nums">
                {maskedCode}
              </p>
              <p className="text-xs text-[#57534E]">
                {maskedName} · {maskedTail}
              </p>
            </div>
          </div>

          <form onSubmit={handleVerify} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="phone-last4"
                className="block text-sm font-medium text-[#18181B]"
              >
                Nhập 4 số cuối điện thoại đặt đơn để xem chi tiết
              </label>
              <input
                id="phone-last4"
                type="text"
                inputMode="numeric"
                maxLength={4}
                required
                autoFocus
                value={phoneLast4}
                onChange={(e) => setPhoneLast4(e.target.value.replace(/\D/g, ""))}
                placeholder="4567"
                className="mt-1.5 w-full rounded-lg border border-[#E6E2DA] bg-[#FAF8F4] px-3 py-2.5 font-mono text-lg tracking-widest text-[#18181B] tabular-nums outline-none focus:border-[#1E40AF] focus:bg-white"
              />
            </div>

            {verifyError ? (
              <div
                role="alert"
                className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-sm text-[#B91C1C]"
              >
                {verifyError}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={verifying || phoneLast4.length !== 4}
              className="w-full select-none rounded-xl bg-[#1E40AF] px-4 py-2.5 text-sm font-medium text-white shadow-xs transition-colors hover:bg-[#1E3A8A] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {verifying ? "Đang kiểm tra..." : "Mở chi tiết đơn"}
            </button>
          </form>

          <div className="mt-5 border-t border-[#E6E2DA] pt-4 text-sm">
            <Link
              href="/"
              className="text-[#57534E] underline-offset-4 hover:text-[#18181B] hover:underline"
            >
              ← Quay lại trang chủ
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const { order, printJobs, canCancel, payment } = details;
  const statusMeta = ORDER_STATUS_META[order.status];
  const displayPrice = order.finalPriceVnd ?? order.estimatedPriceVnd;
  const isUnpaid = payment.amountVnd > 0;
  const stepIndex = getStepIndex(order.status);

  const steps = [
    { label: "Đã nhận", icon: Check },
    {
      label: order.status === "awaiting_deposit" ? "Chờ đặt cọc" : "Chờ in",
      icon: Clock,
    },
    { label: "Đang in", icon: Printer },
    { label: "Mời nhận", icon: PackageCheck },
  ];

  const nextOrderHref =
    order.orderChannel === "remote" ? "/tai-nha" : "/in-truc-tiep";

  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
      <div className="flex items-center justify-between text-sm">
        <Link
          href={nextOrderHref}
          className="pixel-btn-sm bg-[#FFFBF0] px-3 py-1.5 text-xs font-semibold text-[#1A1626] hover:bg-[#F3EAD6]"
        >
          ← Gửi thêm đơn khác
        </Link>
        <span className="border-2 border-[#1A1626] bg-[#FFFBF0] px-2 py-0.5 font-mono text-xs font-semibold text-[#585068]">
          {order.businessDate}
        </span>
      </div>

      {/* Receipt Header Card */}
      <section className="pixel-card p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="font-mono text-xs font-bold uppercase tracking-wider text-[#63534B]">
              Mã lấy đơn của bạn
            </p>
            <h1 className="font-pixel mt-1 text-4xl font-bold tracking-tight text-[#C82829] tabular-nums">
              {order.pickupCode}
            </h1>
            <p className="mt-2 text-sm font-medium text-[#63534B]">
              {order.customerName} · {order.customerPhone}
            </p>
          </div>

          <div className="text-left sm:text-right">
            <span
              className={`inline-block border-2 px-3 py-1 text-xs font-bold ${statusMeta.badgeClass}`}
            >
              {statusMeta.label}
            </span>
            <p className="mt-3 text-xs text-[#63534B]">
              {order.finalPriceVnd !== null
                ? "Tổng tiền xác nhận"
                : order.isPriceEstimate
                  ? "Tổng tạm tính"
                  : "Tổng tiền dự kiến"}
            </p>
            <p className="font-mono text-2xl font-bold text-[#241917] tabular-nums">
              {payment.pendingPrice ? "Chờ quầy báo giá" : formatVnd(displayPrice)}
            </p>
          </div>
        </div>

        {/* 4-Step Connected Pixel Progress Track */}
        {order.status !== "cancelled" ? (
          <div className="relative mt-5 border-t-2 border-dashed border-[#241917]/30 pt-5">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-[36px] right-[12.5%] left-[12.5%] h-1 bg-[#EBE1CF]"
            >
              <div
                className={`h-full transition-all duration-300 ${
                  order.status === "ready" || order.status === "picked_up"
                    ? "bg-[#15803D]"
                    : "bg-[#2B5B84]"
                }`}
                style={{
                  width: `${Math.min(100, Math.max(0, (stepIndex / 3) * 100))}%`,
                }}
              />
            </div>

            <div className="relative grid grid-cols-4 gap-2">
              {steps.map((step, i) => {
                const Icon = step.icon;
                const isReadyOrDone =
                  order.status === "ready" || order.status === "picked_up";
                const completed = i < stepIndex || (isReadyOrDone && i === 3);
                const current = i === stepIndex && !completed;
                return (
                  <div key={step.label} className="text-center">
                    <div
                      className={`mx-auto flex h-8 w-8 items-center justify-center border-2 text-xs font-bold ${
                        completed
                          ? "border-[#15803D] bg-[#DCFCE7] text-[#14532D]"
                          : current
                            ? "border-[#241917] bg-[#2B5B84] text-white shadow-[2px_2px_0px_#241917]"
                            : "border-[#241917]/40 bg-[#F6EFE2] text-[#63534B]"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <p
                      className={`mt-1.5 text-[11px] font-semibold ${
                        completed || current
                          ? "text-[#241917]"
                          : "text-[#63534B]"
                      }`}
                    >
                      {step.label}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        <p className="mt-4 border-t border-[#E6E2DA] pt-4 text-sm text-[#57534E]">
          {payment.pendingPrice && order.status === "awaiting_deposit"
            ? "Quầy sẽ kiểm tra số trang trước khi yêu cầu đặt cọc."
            : statusMeta.description}
        </p>

        {order.operatorNote ? (
          <div className="mt-4 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-3 text-sm text-[#1E3A8A]">
            <strong>Ghi chú từ quầy:</strong> {order.operatorNote}
          </div>
        ) : null}

        {order.status === "picked_up" && props.canSubmitFeedback ? (
          <OrderFeedback key={order.id} orderId={order.id} />
        ) : null}

        {canCancel ? (
          <div className="mt-5 border-t border-[#E6E2DA] pt-4">
            {!confirmingCancel ? (
              <button
                type="button"
                onClick={() => setConfirmingCancel(true)}
                className="select-none rounded-lg border border-[#FECACA] bg-white px-3.5 py-2 text-xs font-medium text-[#B91C1C] transition-colors hover:bg-[#FEF2F2]"
              >
                Hủy đơn này
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm text-[#18181B]">
                  Bạn chắc chắn muốn hủy đơn {order.pickupCode}?
                </span>
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={handleCancel}
                  className="select-none rounded-lg bg-[#B91C1C] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#991B1B] disabled:opacity-50"
                >
                  {cancelling ? "Đang hủy..." : "Xác nhận hủy đơn"}
                </button>
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={() => setConfirmingCancel(false)}
                  className="select-none rounded-lg border border-[#E6E2DA] bg-white px-3.5 py-1.5 text-xs font-medium text-[#57534E]"
                >
                  Giữ lại
                </button>
              </div>
            )}
            {cancelError ? (
              <p className="mt-2 text-xs text-[#B91C1C]">{cancelError}</p>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* PWA Install + Web Push Notification Prompt */}
      {order.status !== "picked_up" && order.status !== "cancelled" ? (
        <CustomerPushPrompt
          scope="order"
          orderId={order.id}
          pickupCode={order.pickupCode}
        />
      ) : null}

      {order.status !== "picked_up" && (order.depositPaid || payment.pendingPrice) && (
        <section role="status" className="paper-card p-5 text-sm font-semibold">
          {order.depositPaid && payment.depositAmountVnd != null && (
            <p>Quầy đã nhận cọc · {formatVnd(payment.depositAmountVnd)}</p>
          )}
          {order.status === "cancelled" ? (
            order.depositPaid && <p>Liên hệ quầy để đối soát tiền cọc của đơn đã hủy.</p>
          ) : payment.needsReview ? (
            <p>Chờ quầy đối soát tiền cọc. Vui lòng không chuyển thêm.</p>
          ) : payment.pendingPrice ? (
            <p>Chưa xác định số trang. Vui lòng chờ quầy xác nhận giá trước khi thanh toán.</p>
          ) : payment.refundVnd > 0 ? (
            <p>Quầy cần hoàn lại {formatVnd(payment.refundVnd)}. Không cần chuyển thêm.</p>
          ) : isUnpaid ? (
            <p>Còn phải trả · {formatVnd(payment.amountVnd)}</p>
          ) : (
            <p>Đã đủ tiền theo giá hiện tại. Không cần chuyển thêm.</p>
          )}
        </section>
      )}

      {/* VietQR Payment Card */}
      {isUnpaid && paymentStale && (
        <p role="alert" className="paper-card p-4">Chưa cập nhật được số dư. Tạm ngừng chuyển tiền đến khi kết nối lại.</p>
      )}
      {isUnpaid && !paymentStale && !cancelling ? (
        <section className="paper-card p-6">
          <div className="flex items-center gap-2">
            <QrCode className="h-4.5 w-4.5 text-[#1E40AF]" />
            <h2 className="text-base font-semibold text-[#18181B]">
              {order.depositPaid ? "Thanh toán phần còn lại" : "Thanh toán chuyển khoản VietQR"}
            </h2>
          </div>

          <p className="mt-2 text-sm">Nếu đã chuyển khoản, hãy chờ quầy xác nhận. Không chuyển lại.</p>
          {payment.hasBankConfigured && payment.vietQrDataUrl ? (
            <div className="mt-4 flex flex-col items-start gap-6 sm:flex-row sm:items-center">
              <div className="rounded-xl border border-[#E6E2DA] bg-white p-2.5 shadow-xs">
                <img
                  src={payment.vietQrDataUrl}
                  alt={`Mã VietQR thanh toán ${order.pickupCode}`}
                  width={220}
                  height={220}
                  className="h-[220px] w-[220px]"
                />
              </div>

              <dl className="flex-1 space-y-2.5 text-sm">
                <div>
                  <dt className="text-xs text-[#57534E]">Ngân hàng</dt>
                  <dd className="font-medium text-[#18181B]">
                    {payment.bankShortName}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[#57534E]">Số tài khoản</dt>
                  <dd className="flex items-center gap-2 font-mono font-semibold text-[#18181B] tabular-nums">
                    <span>{payment.bankAccountNo}</span>
                    <button
                      type="button"
                      onClick={() => copyText("account", payment.bankAccountNo)}
                      className="inline-flex items-center gap-1 rounded-md border border-[#E6E2DA] bg-[#FAF8F4] px-2 py-0.5 font-sans text-xs font-normal text-[#57534E] hover:text-[#18181B]"
                    >
                      {copiedField === "account" ? (
                        <>
                          <Check className="h-3 w-3 text-[#15803D]" />
                          <span>Đã chép</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>Chép</span>
                        </>
                      )}
                    </button>
                  </dd>
                </div>
                {payment.bankAccountName ? (
                  <div>
                    <dt className="text-xs text-[#57534E]">Chủ tài khoản</dt>
                    <dd className="font-medium text-[#18181B]">
                      {payment.bankAccountName}
                    </dd>
                  </div>
                ) : null}
                <div>
                  <dt className="text-xs text-[#57534E]">Số tiền</dt>
                  <dd className="font-mono font-semibold text-[#18181B] tabular-nums">
                    {formatVnd(payment.amountVnd)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[#57534E]">Nội dung chuyển khoản</dt>
                  <dd className="flex items-center gap-2 font-mono font-semibold text-[#1E40AF]">
                    <span>{payment.transferMemo}</span>
                    <button
                      type="button"
                      onClick={() => copyText("memo", payment.transferMemo)}
                      className="inline-flex items-center gap-1 rounded-md border border-[#E6E2DA] bg-[#FAF8F4] px-2 py-0.5 font-sans text-xs font-normal text-[#57534E] hover:text-[#18181B]"
                    >
                      {copiedField === "memo" ? (
                        <>
                          <Check className="h-3 w-3 text-[#15803D]" />
                          <span>Đã chép</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" />
                          <span>Chép</span>
                        </>
                      )}
                    </button>
                  </dd>
                </div>
              </dl>
            </div>
          ) : (
            <p className="mt-2 text-sm text-[#57534E]">
              {order.status === "awaiting_deposit"
                ? "Chưa có mã VietQR. Liên hệ quầy để xác nhận cách đặt cọc."
                : "Thanh toán tại quầy khi nhận đơn."}
            </p>
          )}
        </section>
      ) : null}

      {/* Print jobs list */}
      <section className="paper-card p-6">
        <h2 className="text-base font-semibold text-[#18181B]">
          Chi tiết tài liệu ({printJobs.length} mục)
        </h2>
        <div className="mt-4 divide-y divide-[#E6E2DA]">
          {printJobs.map((job, idx) => (
            <div key={job.id} className="py-3.5 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm font-medium text-[#18181B]">
                  {idx + 1}.{" "}
                  {job.jobKind === "image_bundle"
                    ? `Bộ ${job.originalFilenames.length} ảnh (${job.originalFilenames.join(", ")})`
                    : job.originalFilenames[0]}
                </p>
                <span className="font-mono text-sm font-semibold text-[#18181B] tabular-nums">
                  {job.detectedPages === null ? "Quầy kiểm tra" : formatVnd(job.jobPriceVnd)}
                </span>
              </div>

              <div className="mt-2 flex flex-wrap gap-1.5 text-xs text-[#57534E]">
                <span className="rounded-md border border-[#E6E2DA] bg-[#FAF8F4] px-2 py-0.5 font-mono tabular-nums">
                  {job.copies} bản
                </span>
                <span className="rounded-md border border-[#E6E2DA] bg-[#FAF8F4] px-2 py-0.5">
                  {job.paperSize}
                </span>
                <span className="rounded-md border border-[#E6E2DA] bg-[#FAF8F4] px-2 py-0.5">
                  {ORIENTATION_LABELS[job.paperOrientation] ?? "Theo tệp"}
                </span>
                <span className="rounded-md border border-[#E6E2DA] bg-[#FAF8F4] px-2 py-0.5">
                  {COLOR_LABELS[job.colorMode] ?? job.colorMode}
                </span>
                <span className="rounded-md border border-[#E6E2DA] bg-[#FAF8F4] px-2 py-0.5">
                  {SIDES_LABELS[job.sides] ?? job.sides}
                </span>
                {job.detectedPages !== null ? (
                  <span className="rounded-md border border-[#E6E2DA] bg-[#FAF8F4] px-2 py-0.5 font-mono tabular-nums">
                    {job.detectedPages}{" "}
                    {job.originalFilenames[0]?.toLowerCase().endsWith(".pptx")
                      ? "slide"
                      : "trang"}
                  </span>
                ) : null}
                {job.coverType !== "none" ? (
                  <span className="rounded-md border border-[#E6E2DA] bg-[#FAF8F4] px-2 py-0.5">
                    {COVER_LABELS[job.coverType] ?? job.coverType}
                  </span>
                ) : null}
                {job.finishing !== "none" ? (
                  <span className="rounded-md border border-[#E6E2DA] bg-[#FAF8F4] px-2 py-0.5">
                    {FINISHING_LABELS[job.finishing] ?? job.finishing}
                  </span>
                ) : null}
                {job.bindingGutter ? (
                  <span className="rounded-md border border-[#F59E0B] bg-[#FFFBEB] px-2 py-0.5 font-medium text-[#92400E]">
                    Chừa lề đóng cuốn
                  </span>
                ) : null}
                {job.pagesPerSide === 2 ? (
                  <span className="rounded-md border border-[#E6E2DA] bg-[#FAF8F4] px-2 py-0.5">
                    2 trang/mặt
                  </span>
                ) : null}
                {job.pageRange !== "all" ? (
                  <span className="rounded-md border border-[#E6E2DA] bg-[#FAF8F4] px-2 py-0.5 font-mono">
                    Trang: {job.pageRange}
                  </span>
                ) : null}
              </div>

              {job.customerNote ? (
                <p className="mt-2 text-xs text-[#57534E]">
                  Ghi chú: {job.customerNote}
                </p>
              ) : null}
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
