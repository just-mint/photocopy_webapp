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
import type { CounterOrderItem } from "@/server/counter";
import type { DailyReportData } from "@/server/owner";

export function normalizeSearchText(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "d");
}

export function matchesCounterOrderSearch(
  order: CounterOrderItem,
  query: string,
): boolean {
  const normalizedQuery = normalizeSearchText(query);
  if (!normalizedQuery) return true;

  if (normalizeSearchText(order.pickupCode).includes(normalizedQuery)) {
    return true;
  }
  if (normalizeSearchText(order.customerName).includes(normalizedQuery)) {
    return true;
  }
  if (normalizeSearchText(order.customerPhone).includes(normalizedQuery)) {
    return true;
  }

  for (const job of order.jobs) {
    for (const filename of job.originalFilenames) {
      if (normalizeSearchText(filename).includes(normalizedQuery)) {
        return true;
      }
    }
  }

  return false;
}

export function formatOrderSummaryText(
  order: CounterOrderItem,
  shopName = "Photocopy 115",
): string {
  const statusLabel = ORDER_STATUS_META[order.status].label;
  const channelLabel =
    order.orderChannel === "direct" ? "Tại quầy" : "Đặt từ xa";
  const depositTag = order.depositPaid ? " · Đã nhận cọc" : "";
  const lines: string[] = [
    `[${order.pickupCode}] ${shopName} (${channelLabel}) — ${order.customerName} (${order.customerPhone})`,
    `Trạng thái: ${statusLabel}${depositTag}`,
  ];

  order.jobs.forEach((job, idx) => {
    const fileLabel =
      job.jobKind === "image_bundle"
        ? `Bộ ${job.originalFilenames.length} ảnh (${job.originalFilenames.join(", ")})`
        : job.originalFilenames[0] ?? "Tài liệu";

    const parts: string[] = [
      `×${job.copies} bản`,
      job.paperSize,
      ORIENTATION_LABELS[job.paperOrientation] ?? "Theo tệp",
      COLOR_LABELS[job.colorMode] ?? job.colorMode,
      SIDES_LABELS[job.sides] ?? job.sides,
    ];
    if (job.detectedPages !== null) {
      parts.push(`${job.detectedPages} trang`);
    }
    if (job.coverType !== "none") {
      parts.push(COVER_LABELS[job.coverType] ?? job.coverType);
    }
    if (job.finishing !== "none") {
      parts.push(FINISHING_LABELS[job.finishing] ?? job.finishing);
    }
    if (job.bindingGutter) {
      parts.push("Chừa lề đóng cuốn");
    }
    if (job.pagesPerSide === 2) {
      parts.push("2 trang/mặt");
    }
    if (job.pageRange !== "all") {
      parts.push(`Trang: ${job.pageRange}`);
    }

    lines.push(`${idx + 1}) ${fileLabel} — ${parts.join(" · ")}`);
    if (job.customerNote) {
      lines.push(`   • Khách dặn: ${job.customerNote}`);
    }
  });

  const displayPrice = order.finalPriceVnd ?? order.estimatedPriceVnd;
  const estSuffix =
    order.isPriceEstimate && order.finalPriceVnd === null ? " (tạm tính)" : "";
  lines.push(`Tổng tiền: ${formatVnd(displayPrice)}${estSuffix}`);

  if (order.operatorNote && order.operatorNote.trim()) {
    lines.push(`Ghi chú quầy: ${order.operatorNote.trim()}`);
  }

  return lines.join("\n");
}

export interface OrderWaitStatus {
  elapsedMinutes: number;
  label: string;
  isOverdue: boolean;
}

export function computeOrderWaitStatus(
  createdAtIso: string,
  status: OrderStatus,
  nowMs: number,
): OrderWaitStatus {
  const createdMs = Date.parse(createdAtIso);
  const elapsedMinutes = Number.isFinite(createdMs)
    ? Math.max(0, Math.floor((nowMs - createdMs) / 60_000))
    : 0;

  if (status === "picked_up" || status === "cancelled") {
    return { elapsedMinutes, label: "", isOverdue: false };
  }

  const hours = Math.floor(elapsedMinutes / 60);
  const mins = elapsedMinutes % 60;
  const durationPart =
    elapsedMinutes < 1
      ? "vừa gửi"
      : hours > 0
        ? `${hours}g${mins > 0 ? `${mins}p` : ""}`
        : `${elapsedMinutes}p`;

  if (status === "ready") {
    return {
      elapsedMinutes,
      label:
        elapsedMinutes < 1 ? "Chờ lấy · vừa xong" : `Chờ lấy ${durationPart}`,
      isOverdue: false,
    };
  }

  return {
    elapsedMinutes,
    label: elapsedMinutes < 1 ? "Vừa gửi" : `Chờ ${durationPart}`,
    isOverdue: elapsedMinutes > 15,
  };
}

export function shiftBusinessDateIso(dateIso: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso.trim());
  if (!match) return dateIso;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function escapeCsvCell(value: string | number, guardFormula = false): string {
  let str = String(value);
  if (guardFormula && /^[=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatVietnamTimestamp(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour12: false,
  }).formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  return `${map.hour}:${map.minute} ${map.day}/${map.month}/${map.year}`;
}

export function buildDailyReportCsv(report: DailyReportData): string {
  const rows: string[][] = [
    [
      "Mã đơn",
      "Khách hàng",
      "Trạng thái",
      "Thanh toán",
      "Số tiền (VND)",
      "Giờ tạo",
      "Giờ đóng",
    ],
  ];

  for (const item of report.orders) {
    const statusLabel = ORDER_STATUS_META[item.status]?.label ?? item.status;
    const payLabel =
      item.paymentMethod === "cash"
        ? item.depositAmountVnd
          ? `VietQR ${formatVnd(item.depositAmountVnd)} + Tiền mặt ${formatVnd(item.amountVnd - item.depositAmountVnd)}`
          : "Tiền mặt"
        : item.paymentMethod === "vietqr"
          ? "VietQR"
          : "—";

    rows.push([
      escapeCsvCell(item.pickupCode, true),
      escapeCsvCell(item.customerName, true),
      escapeCsvCell(statusLabel, true),
      escapeCsvCell(payLabel, true),
      escapeCsvCell(item.amountVnd, false),
      escapeCsvCell(formatVietnamTimestamp(item.createdAt), true),
      escapeCsvCell(formatVietnamTimestamp(item.closedAt), true),
    ]);
  }

  rows.push([]);
  rows.push([
    escapeCsvCell("Tổng tiền mặt", true),
    "",
    "",
    "",
    escapeCsvCell(report.cashTotalVnd, false),
    "",
    "",
  ]);
  rows.push([
    escapeCsvCell("Tổng chuyển khoản VietQR", true),
    "",
    "",
    "",
    escapeCsvCell(report.vietqrTotalVnd, false),
    "",
    "",
  ]);
  rows.push([
    escapeCsvCell("TỔNG DOANH THU ĐÃ THU", true),
    "",
    "",
    "",
    escapeCsvCell(report.grandTotalVnd, false),
    "",
    "",
  ]);
  rows.push([
    escapeCsvCell("Thống kê đơn", true),
    escapeCsvCell(
      `${report.completedCount} hoàn tất · ${report.activeCount} đang mở · ${report.cancelledCount} hủy`,
      true,
    ),
    "",
    "",
    "",
    "",
    "",
  ]);

  return `\uFEFF${rows.map((r) => r.join(",")).join("\r\n")}`;
}
