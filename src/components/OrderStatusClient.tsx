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
  SIDES_LABELS,
} from "@/domain/labels";
import { formatVnd } from "@/domain/pricing";
import type { OrderStatus } from "@/domain/types";
import type { AuthorizedOrderDetails } from "@/server/orders";
import { CustomerPushPrompt } from "./CustomerPushPrompt";

export type OrderPageProps =
  | {
      authorized: true;
      data: AuthorizedOrderDetails;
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
    const fetchLatest = async () => {
      try {
        const res = await fetch(`/api/orders/${orderId}`, { cache: "no-store" });
        if (res.ok) {
          const fresh = (await res.json()) as AuthorizedOrderDetails;
          setDetails(fresh);
        }
      } catch {
        // Ignore transient poll failure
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
          <div className="flex items-center gap-3 border-b border-line pb-4">
            <span className="flex h-10 w-10 items-center justify-center rounded-control bg-accent-soft text-accent">
              <Lock className="h-5 w-5" />
            </span>
            <div>
              <p className="font-mono text-2xl font-semibold text-ink tabular-nums">
                {maskedCode}
              </p>
              <p className="text-xs text-muted">
                {maskedName} · {maskedTail}
              </p>
            </div>
          </div>

          <form onSubmit={handleVerify} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="phone-last4"
                className="block text-sm font-medium text-ink"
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
                className="mt-1.5 w-full rounded-control border border-line bg-paper px-3 py-2.5 font-mono text-lg tracking-widest text-ink tabular-nums focus:border-accent focus:bg-surface"
              />
            </div>

            {verifyError ? (
              <div
                role="alert"
                className="rounded-control border border-danger bg-danger-soft px-3 py-2 text-sm text-danger"
              >
                {verifyError}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={verifying || phoneLast4.length !== 4}
              className="w-full select-none rounded-control bg-accent px-4 py-2.5 text-sm font-medium text-inverse transition-colors hover:bg-accent-hover disabled:cursor-not-allowed"
            >
              {verifying ? "Đang kiểm tra..." : "Mở chi tiết đơn"}
            </button>
          </form>

          <div className="mt-5 border-t border-line pt-4 text-sm">
            <Link
              href="/"
              className="text-muted underline-offset-4 hover:text-ink hover:underline"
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
  const isUnpaid = order.paymentMethod === "none" && order.status !== "cancelled";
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
          className="action-sm bg-warning-soft px-3 py-1.5 text-xs font-semibold text-ink hover:bg-hover"
        >
          ← Gửi thêm đơn khác
        </Link>
        <span className="border border-line bg-warning-soft px-2 py-0.5 font-mono text-xs font-semibold text-muted">
          {order.businessDate}
        </span>
      </div>

      {/* Receipt Header Card */}
      <section className="surface-card p-panel">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="font-mono text-xs font-bold uppercase tracking-wider text-muted">
              Mã lấy đơn của bạn
            </p>
            <h1 className="font-display mt-1 text-display font-bold tracking-tight text-brand tabular-nums">
              {order.pickupCode}
            </h1>
            <p className="mt-2 text-sm font-medium text-muted">
              {order.customerName} · {order.customerPhone}
            </p>
          </div>

          <div className="text-left sm:text-right">
            <span
              className={`inline-block border px-3 py-1 text-xs font-bold ${statusMeta.badgeClass}`}
            >
              {statusMeta.label}
            </span>
            <p className="mt-3 text-xs text-muted">
              {order.finalPriceVnd !== null
                ? "Tổng tiền xác nhận"
                : order.isPriceEstimate
                  ? "Tổng tạm tính"
                  : "Tổng tiền dự kiến"}
            </p>
            <p className="font-mono text-2xl font-bold text-ink tabular-nums">
              {formatVnd(displayPrice)}
            </p>
          </div>
        </div>

        {/* 4-Step Connected Pixel Progress Track */}
        {order.status !== "cancelled" ? (
          <div className="relative mt-5 border-t border-line pt-5">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-[36px] right-[12.5%] left-[12.5%] h-1 bg-subtle"
            >
              <div
                className={`h-full transition-all duration-300 ${
                  order.status === "ready" || order.status === "picked_up"
                    ? "bg-success"
                    : "bg-accent"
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
                      className={`mx-auto flex h-8 w-8 items-center justify-center border text-xs font-bold ${
                        completed
                          ? "border-success bg-success-soft text-success"
                          : current
                            ? "border-line bg-accent text-inverse"
                            : "border-line bg-paper text-muted"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <p
                      className={`mt-1.5 text-label font-semibold ${
                        completed || current
                          ? "text-ink"
                          : "text-muted"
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

        <p className="mt-4 border-t border-line pt-4 text-sm text-muted">
          {statusMeta.description}
        </p>

        {order.operatorNote ? (
          <div className="mt-4 rounded-control border border-accent bg-accent-soft px-4 py-3 text-sm text-accent-ink">
            <strong>Ghi chú từ quầy:</strong> {order.operatorNote}
          </div>
        ) : null}

        {canCancel ? (
          <div className="mt-5 border-t border-line pt-4">
            {!confirmingCancel ? (
              <button
                type="button"
                onClick={() => setConfirmingCancel(true)}
                className="select-none rounded-control border border-danger bg-surface px-3.5 py-2 text-xs font-medium text-danger transition-colors hover:bg-danger-soft"
              >
                Hủy đơn này
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm text-ink">
                  Bạn chắc chắn muốn hủy đơn {order.pickupCode}?
                </span>
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={handleCancel}
                  className="select-none rounded-control bg-danger px-3.5 py-1.5 text-xs font-medium text-inverse hover:bg-danger-hover"
                >
                  {cancelling ? "Đang hủy..." : "Xác nhận hủy đơn"}
                </button>
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={() => setConfirmingCancel(false)}
                  className="select-none rounded-control border border-line bg-surface px-3.5 py-1.5 text-xs font-medium text-muted"
                >
                  Giữ lại
                </button>
              </div>
            )}
            {cancelError ? (
              <p className="mt-2 text-xs text-danger">{cancelError}</p>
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

      {/* VietQR Payment Card */}
      {isUnpaid ? (
        <section className="paper-card p-6">
          <div className="flex items-center gap-2">
            <QrCode className="h-4.5 w-4.5 text-accent" />
            <h2 className="text-base font-semibold text-ink">
              Thanh toán chuyển khoản VietQR
            </h2>
          </div>

          {payment.hasBankConfigured && payment.vietQrDataUrl ? (
            <div className="mt-4 flex flex-col items-start gap-6 sm:flex-row sm:items-center">
              <div className="rounded-control border border-line bg-surface p-2.5">
                <img
                  src={payment.vietQrDataUrl}
                  alt={`Mã VietQR thanh toán ${order.pickupCode}`}
                  width={220}
                  height={220}
                  className="aspect-square h-auto w-full max-w-[220px]"
                />
              </div>

              <dl className="flex-1 space-y-2.5 text-sm">
                <div>
                  <dt className="text-xs text-muted">Ngân hàng</dt>
                  <dd className="font-medium text-ink">
                    {payment.bankShortName}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Số tài khoản</dt>
                  <dd className="flex items-center gap-2 font-mono font-semibold text-ink tabular-nums">
                    <span>{payment.bankAccountNo}</span>
                    <button
                      type="button"
                      onClick={() => copyText("account", payment.bankAccountNo)}
                      className="inline-flex items-center gap-1 rounded-control border border-line bg-paper px-2 py-0.5 font-sans text-xs font-normal text-muted hover:text-ink"
                    >
                      {copiedField === "account" ? (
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
                  </dd>
                </div>
                {payment.bankAccountName ? (
                  <div>
                    <dt className="text-xs text-muted">Chủ tài khoản</dt>
                    <dd className="font-medium text-ink">
                      {payment.bankAccountName}
                    </dd>
                  </div>
                ) : null}
                <div>
                  <dt className="text-xs text-muted">Số tiền</dt>
                  <dd className="font-mono font-semibold text-ink tabular-nums">
                    {formatVnd(payment.amountVnd)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Nội dung chuyển khoản</dt>
                  <dd className="flex items-center gap-2 font-mono font-semibold text-accent">
                    <span>{payment.transferMemo}</span>
                    <button
                      type="button"
                      onClick={() => copyText("memo", payment.transferMemo)}
                      className="inline-flex items-center gap-1 rounded-control border border-line bg-paper px-2 py-0.5 font-sans text-xs font-normal text-muted hover:text-ink"
                    >
                      {copiedField === "memo" ? (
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
                  </dd>
                </div>
              </dl>
            </div>
          ) : (
            <p className="mt-2 text-sm text-muted">
              Thanh toán tiền mặt hoặc quét mã QR trực tiếp tại quầy khi nhận
              đơn (quầy chưa cấu hình VietQR trực tuyến).
            </p>
          )}
        </section>
      ) : null}

      {/* Print jobs list */}
      <section className="paper-card p-6">
        <h2 className="text-base font-semibold text-ink">
          Chi tiết tài liệu ({printJobs.length} mục)
        </h2>
        <div className="mt-4 divide-y divide-line">
          {printJobs.map((job, idx) => (
            <div key={job.id} className="py-3.5 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm font-medium text-ink">
                  {idx + 1}.{" "}
                  {job.jobKind === "image_bundle"
                    ? `Bộ ${job.originalFilenames.length} ảnh (${job.originalFilenames.join(", ")})`
                    : job.originalFilenames[0]}
                </p>
                <span className="font-mono text-sm font-semibold text-ink tabular-nums">
                  {formatVnd(job.jobPriceVnd)}
                </span>
              </div>

              <div className="mt-2 flex flex-wrap gap-1.5 text-xs text-muted">
                <span className="rounded-control border border-line bg-paper px-2 py-0.5 font-mono tabular-nums">
                  {job.copies} bản
                </span>
                <span className="rounded-control border border-line bg-paper px-2 py-0.5">
                  {job.paperSize}
                </span>
                <span className="rounded-control border border-line bg-paper px-2 py-0.5">
                  {COLOR_LABELS[job.colorMode] ?? job.colorMode}
                </span>
                <span className="rounded-control border border-line bg-paper px-2 py-0.5">
                  {SIDES_LABELS[job.sides] ?? job.sides}
                </span>
                {job.detectedPages !== null ? (
                  <span className="rounded-control border border-line bg-paper px-2 py-0.5 font-mono tabular-nums">
                    {job.detectedPages}{" "}
                    {job.originalFilenames[0]?.toLowerCase().endsWith(".pptx")
                      ? "slide"
                      : "trang"}
                  </span>
                ) : null}
                {job.coverType !== "none" ? (
                  <span className="rounded-control border border-line bg-paper px-2 py-0.5">
                    {COVER_LABELS[job.coverType] ?? job.coverType}
                  </span>
                ) : null}
                {job.finishing !== "none" ? (
                  <span className="rounded-control border border-line bg-paper px-2 py-0.5">
                    {FINISHING_LABELS[job.finishing] ?? job.finishing}
                  </span>
                ) : null}
                {job.bindingGutter ? (
                  <span className="rounded-control border border-warning bg-warning-soft px-2 py-0.5 font-medium text-warning">
                    Chừa lề đóng cuốn
                  </span>
                ) : null}
                {job.pagesPerSide === 2 ? (
                  <span className="rounded-control border border-line bg-paper px-2 py-0.5">
                    2 trang/mặt
                  </span>
                ) : null}
                {job.pageRange !== "all" ? (
                  <span className="rounded-control border border-line bg-paper px-2 py-0.5 font-mono">
                    Trang: {job.pageRange}
                  </span>
                ) : null}
              </div>

              {job.customerNote ? (
                <p className="mt-2 text-xs text-muted">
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
