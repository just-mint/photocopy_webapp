import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "@/db/bootstrap";
import { orders, printDispatches, printJobs, shopSettings } from "@/db/schema";
import { balanceFor } from "@/domain/balance";
import { vietnamDayBounds } from "@/domain/pickup-code";
import type { AgentOnlineStatus, PrinterOption } from "@/domain/print-dispatch";
import type { OrderChannel, OrderStatus, PaymentMethod } from "@/domain/types";
import {
  getLatestDispatchesByJobIds,
  getPrintAgentOverview,
  recoverStalePrintDispatches,
  type JobDispatchSummary,
} from "./print-dispatch";

export interface CounterJobItem {
  id: string;
  sortOrder: number;
  jobKind: string;
  originalFilenames: string[];
  hasPrintPdf: boolean;
  totalSizeBytes: number;
  detectedPages: number | null;
  copies: number;
  colorMode: string;
  sides: string;
  paperSize: string;
  paperOrientation: string;
  coverType: string;
  pageRange: string;
  pagesPerSide: number;
  finishing: string;
  bindingGutter: boolean;
  customerNote: string | null;
  jobPriceVnd: number;
  latestDispatch?: JobDispatchSummary | null;
}

export interface CounterOrderItem {
  id: string;
  pickupCode: string;
  businessDate: string;
  customerName: string;
  customerPhone: string;
  orderChannel: OrderChannel;
  status: OrderStatus;
  isPriceEstimate: boolean;
  estimatedPriceVnd: number;
  finalPriceVnd: number | null;
  paymentMethod: PaymentMethod;
  depositPaid: boolean;
  depositAmountVnd?: number | null;
  operatorNote: string | null;
  createdAt: string;
  closedAt: string | null;
  filesPurgedAt: string | null;
  jobs: CounterJobItem[];
}

export interface CounterQueueData {
  shopName: string;
  isOpen: boolean;
  openingHoursText: string;
  printAgent: AgentOnlineStatus;
  printers: PrinterOption[];
  activeOrders: CounterOrderItem[];
  closedTodayOrders: CounterOrderItem[];
  updatedAt: string;
}

const ACTIVE_COUNTER_STATUSES: OrderStatus[] = [
  "queued",
  "awaiting_deposit",
  "printing",
  "ready",
];
const CLOSED_COUNTER_STATUSES: OrderStatus[] = ["picked_up", "cancelled"];

function mapOrderRow(
  row: typeof orders.$inferSelect,
  jobs: Array<typeof printJobs.$inferSelect>,
  latestDispatches: Map<string, JobDispatchSummary>,
): CounterOrderItem {
  return {
    id: row.id,
    pickupCode: row.pickupCode,
    businessDate: row.businessDate,
    customerName: row.customerName,
    customerPhone: row.customerPhone,
    orderChannel: row.orderChannel,
    status: row.status,
    isPriceEstimate: row.isPriceEstimate,
    estimatedPriceVnd: row.estimatedPriceVnd,
    finalPriceVnd: row.finalPriceVnd,
    paymentMethod: row.paymentMethod,
    depositPaid: row.depositPaid,
    depositAmountVnd: row.depositAmountVnd,
    operatorNote: row.operatorNote,
    createdAt: row.createdAt.toISOString(),
    closedAt: row.closedAt ? row.closedAt.toISOString() : null,
    filesPurgedAt: row.filesPurgedAt ? row.filesPurgedAt.toISOString() : null,
    jobs: jobs.map((job) => ({
      id: job.id,
      sortOrder: job.sortOrder,
      jobKind: job.jobKind,
      originalFilenames: job.originalFilenames,
      hasPrintPdf: Boolean(job.r2PrintPdfKey),
      totalSizeBytes: job.totalSizeBytes,
      detectedPages: job.detectedPages,
      copies: job.copies,
      colorMode: job.colorMode,
      sides: job.sides,
      paperSize: job.paperSize,
      paperOrientation: job.paperOrientation,
      coverType: job.coverType,
      pageRange: job.pageRange,
      pagesPerSide: job.pagesPerSide,
      finishing: job.finishing,
      bindingGutter: job.bindingGutter,
      customerNote: job.customerNote,
      jobPriceVnd: job.jobPriceVnd,
      latestDispatch: latestDispatches.get(job.id) ?? null,
    })),
  };
}

export async function getCounterQueue(
  db: AppDatabase,
): Promise<CounterQueueData> {
  const { start, end } = vietnamDayBounds();

  // Opportunistic stale-dispatch recovery even if the Print Agent died completely
  await recoverStalePrintDispatches(db);

  const [[settings], activeRows, closedRows, printAgentOverview] =
    await Promise.all([
      db
        .select({
          shopName: shopSettings.shopName,
          isOpen: shopSettings.isOpen,
          openingHoursText: shopSettings.openingHoursText,
        })
        .from(shopSettings)
        .where(eq(shopSettings.id, 1))
        .limit(1),
      db
        .select()
        .from(orders)
        .where(inArray(orders.status, ACTIVE_COUNTER_STATUSES))
        .orderBy(asc(orders.createdAt)),
      db
        .select()
        .from(orders)
        .where(
          and(
            gte(orders.closedAt, start),
            lt(orders.closedAt, end),
            inArray(orders.status, CLOSED_COUNTER_STATUSES),
          ),
        )
        .orderBy(desc(orders.closedAt)),
      getPrintAgentOverview(db),
    ]);

  const allOrderIds = [...activeRows, ...closedRows].map((o) => o.id);
  const jobsByOrder = new Map<string, Array<typeof printJobs.$inferSelect>>();
  let latestDispatches = new Map<string, JobDispatchSummary>();

  if (allOrderIds.length > 0) {
    const jobRows = await db
      .select()
      .from(printJobs)
      .where(inArray(printJobs.orderId, allOrderIds))
      .orderBy(asc(printJobs.sortOrder));

    const allJobIds: string[] = [];
    for (const job of jobRows) {
      allJobIds.push(job.id);
      const list = jobsByOrder.get(job.orderId) ?? [];
      list.push(job);
      jobsByOrder.set(job.orderId, list);
    }

    latestDispatches = await getLatestDispatchesByJobIds(db, allJobIds);
  }

  return {
    shopName: settings?.shopName ?? "Photocopy 115",
    isOpen: settings?.isOpen ?? true,
    openingHoursText:
      settings?.openingHoursText ?? "07:00 – 21:00 (Thứ 2 – Chủ nhật)",
    printAgent: printAgentOverview.agent,
    printers: printAgentOverview.printers,
    activeOrders: activeRows.map((row) =>
      mapOrderRow(row, jobsByOrder.get(row.id) ?? [], latestDispatches),
    ),
    closedTodayOrders: closedRows.map((row) =>
      mapOrderRow(row, jobsByOrder.get(row.id) ?? [], latestDispatches),
    ),
    updatedAt: new Date().toISOString(),
  };
}

const priceSchema = z.number().int().min(0).max(100_000_000);
const noteSchema = z.string().trim().max(500).nullable().optional();

export const operatorOrderActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("confirm_price"),
    finalPriceVnd: priceSchema,
    operatorNote: noteSchema,
  }),
  z.object({
    action: z.literal("confirm_deposit"),
    depositAmountVnd: priceSchema.min(
      1,
      "Số tiền cọc thực nhận phải lớn hơn 0đ.",
    ),
  }),
  z.object({
    action: z.literal("start_printing"),
    finalPriceVnd: priceSchema.optional(),
    operatorNote: noteSchema,
  }),
  z.object({
    action: z.literal("mark_ready"),
    finalPriceVnd: priceSchema.optional(),
    operatorNote: noteSchema,
  }),
  z.object({
    action: z.literal("mark_picked_up"),
    expectedDepositVnd: priceSchema.optional(),
    refundConfirmedVnd: priceSchema.optional(),
    paymentMethod: z.enum(["cash", "vietqr"]),
    finalPriceVnd: priceSchema.optional(),
  }),
  z.object({
    action: z.literal("cancel"),
    operatorNote: noteSchema,
  }),
]);

export type OperatorOrderAction = z.infer<typeof operatorOrderActionSchema>;

export type OperatorActionResult =
  | {
      ok: true;
      order: typeof orders.$inferSelect;
      previousOrder: typeof orders.$inferSelect;
      appliedAction: OperatorOrderAction;
      hadInFlightPrintingDispatches?: boolean;
    }
  | { ok: false; statusCode: 400 | 404 | 409; error: string };

export async function applyOperatorOrderAction(
  db: AppDatabase,
  orderId: string,
  rawAction: unknown,
): Promise<OperatorActionResult> {
  const parsed = operatorOrderActionSchema.safeParse(rawAction);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 400,
      error: parsed.error.issues[0]?.message ?? "Thao tác không hợp lệ.",
    };
  }

  const [existing] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);

  if (!existing) {
    return { ok: false, statusCode: 404, error: "Không tìm thấy đơn hàng." };
  }

  const isClosed =
    existing.status === "picked_up" || existing.status === "cancelled";
  const act = parsed.data;

  if (isClosed) {
    return {
      ok: false,
      statusCode: 409,
      error: "Đơn hàng đã đóng, không thể thay đổi trạng thái.",
    };
  }

  if (existing.finalPriceVnd === null && act.action !== "confirm_price" && act.action !== "cancel") {
    const [uncounted] = await db.select({ id: printJobs.id }).from(printJobs)
      .where(and(eq(printJobs.orderId, orderId), isNull(printJobs.detectedPages))).limit(1);
    if (uncounted) {
      return { ok: false, statusCode: 409, error: "Cần lưu giá cuối sau khi kiểm tra số trang." };
    }
  }

  const patch: Partial<typeof orders.$inferInsert> = {};

  switch (act.action) {
    case "confirm_price": {
      if (existing.orderChannel === "remote" && !existing.depositPaid &&
          (existing.status === "queued" || existing.status === "awaiting_deposit")) {
        const [settings] = await db.select({ threshold: shopSettings.depositThresholdVnd })
          .from(shopSettings).where(eq(shopSettings.id, 1));
        patch.status = act.finalPriceVnd > 0 && act.finalPriceVnd >= (settings?.threshold ?? 50000)
          ? "awaiting_deposit" : "queued";
      }
      patch.finalPriceVnd = act.finalPriceVnd;
      patch.isPriceEstimate = false;
      if (act.operatorNote !== undefined) {
        patch.operatorNote = act.operatorNote || null;
      }
      break;
    }

    case "confirm_deposit": {
      const legacy = existing.depositPaid && existing.depositAmountVnd === null;
      if (!legacy && (existing.status !== "awaiting_deposit" || existing.depositPaid)) {
        return { ok: false, statusCode: 409, error: "Đơn không chờ xác nhận cọc." };
      }
      patch.depositAmountVnd = act.depositAmountVnd;
      patch.depositPaid = true;
      if (existing.status === "awaiting_deposit") {
        patch.status = "queued";
      }
      break;
    }

    case "start_printing": {
      if (
        existing.status !== "queued" &&
        existing.status !== "awaiting_deposit"
      ) {
        return {
          ok: false,
          statusCode: 409,
          error: "Chỉ có thể bắt đầu in đơn đang chờ xử lý hoặc chờ đặt cọc.",
        };
      }
      patch.status = "printing";
      if (act.finalPriceVnd !== undefined) {
        patch.finalPriceVnd = act.finalPriceVnd;
        patch.isPriceEstimate = false;
      }
      if (act.operatorNote !== undefined) {
        patch.operatorNote = act.operatorNote || null;
      }
      break;
    }

    case "mark_ready": {
      if (existing.status !== "printing" && existing.status !== "queued") {
        return {
          ok: false,
          statusCode: 409,
          error: "Chỉ có thể báo in xong từ trạng thái đang in hoặc chờ xử lý.",
        };
      }
      patch.status = "ready";
      if (act.finalPriceVnd !== undefined) {
        patch.finalPriceVnd = act.finalPriceVnd;
        patch.isPriceEstimate = false;
      }
      if (act.operatorNote !== undefined) {
        patch.operatorNote = act.operatorNote || null;
      }
      break;
    }

    case "mark_picked_up": {
      if (existing.status !== "ready" && existing.status !== "printing") {
        return {
          ok: false,
          statusCode: 409,
          error: "Chỉ có thể giao đơn khi đang in hoặc đã in xong.",
        };
      }
      patch.status = "picked_up";
      const total = act.finalPriceVnd ?? existing.finalPriceVnd ?? existing.estimatedPriceVnd;
      const balance = balanceFor(total, existing);
      if (balance.needsReview || (act.expectedDepositVnd ?? 0) !== (existing.depositAmountVnd ?? 0)) {
        return { ok: false, statusCode: 409, error: "Vui lòng kiểm tra lại số tiền cọc trước khi giao." };
      }
      if ((act.refundConfirmedVnd ?? 0) !== balance.refundVnd) {
        return { ok: false, statusCode: 409, error: "Xác nhận đúng số tiền đã hoàn trước khi giao." };
      }
      patch.paymentMethod = existing.depositPaid && balance.dueVnd === 0 ? "vietqr" : act.paymentMethod;
      patch.closedAt = new Date();
      patch.finalPriceVnd =
        act.finalPriceVnd ??
        existing.finalPriceVnd ??
        existing.estimatedPriceVnd;
      patch.isPriceEstimate = false;
      break;
    }

    case "cancel": {
      patch.status = "cancelled";
      patch.closedAt = new Date();
      if (act.operatorNote !== undefined) {
        patch.operatorNote = act.operatorNote || null;
      }
      break;
    }
  }

  const txResult = await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(orders)
      .set(patch)
      .where(
        and(
          eq(orders.id, orderId),
          eq(orders.status, existing.status),
          sql`${orders.depositAmountVnd} IS NOT DISTINCT FROM ${existing.depositAmountVnd}`,
          sql`${orders.finalPriceVnd} IS NOT DISTINCT FROM ${existing.finalPriceVnd}`,
        ),
      )
      .returning();

    if (!updated) {
      return null;
    }

    let hadInFlightPrintingDispatches = false;
    if (act.action === "cancel") {
      await tx
        .update(printDispatches)
        .set({
          status: "cancelled",
          errorMessage: "Đơn hàng đã bị hủy.",
          completedAt: new Date(),
        })
        .where(
          and(
            eq(printDispatches.orderId, orderId),
            eq(printDispatches.status, "pending"),
          ),
        );

      const [inFlight] = await tx
        .select({ id: printDispatches.id })
        .from(printDispatches)
        .where(
          and(
            eq(printDispatches.orderId, orderId),
            eq(printDispatches.status, "printing"),
          ),
        )
        .limit(1);
      hadInFlightPrintingDispatches = Boolean(inFlight);
    }

    return { updated, hadInFlightPrintingDispatches };
  });

  if (!txResult) {
    return { ok: false, statusCode: 409, error: "Đơn đã thay đổi. Vui lòng tải lại." };
  }

  return {
    ok: true,
    order: txResult.updated,
    previousOrder: existing,
    appliedAction: act,
    hadInFlightPrintingDispatches: txResult.hadInFlightPrintingDispatches,
  };
}

export async function setShopOpenStatus(
  db: AppDatabase,
  isOpen: boolean,
): Promise<boolean> {
  const [updated] = await db
    .update(shopSettings)
    .set({ isOpen, updatedAt: new Date() })
    .where(eq(shopSettings.id, 1))
    .returning({ isOpen: shopSettings.isOpen });
  return updated?.isOpen ?? isOpen;
}

export async function resolveJobFileKey(
  db: AppDatabase,
  orderId: string,
  jobId: string,
  kind: "print_pdf" | "original",
  index: number = 0,
): Promise<{ key: string; filename: string } | { error: string; status: number }> {
  const [[orderRow], [jobRow]] = await Promise.all([
    db
      .select({
        id: orders.id,
        pickupCode: orders.pickupCode,
        filesPurgedAt: orders.filesPurgedAt,
      })
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1),
    db
      .select()
      .from(printJobs)
      .where(and(eq(printJobs.id, jobId), eq(printJobs.orderId, orderId)))
      .limit(1),
  ]);

  if (!orderRow || !jobRow) {
    return { error: "Không tìm thấy tệp của đơn hàng.", status: 404 };
  }
  if (orderRow.filesPurgedAt !== null) {
    return {
      error: "Tệp của đơn này đã được tự động xóa sau 24 giờ hoàn tất.",
      status: 410,
    };
  }

  if (kind === "print_pdf") {
    if (!jobRow.r2PrintPdfKey) {
      return {
        error: "Mục in này chưa có bản PDF để mở trực tiếp.",
        status: 404,
      };
    }
    const filename =
      jobRow.jobKind === "pdf"
        ? jobRow.originalFilenames[0] ?? `${orderRow.pickupCode}.pdf`
        : jobRow.jobKind === "office"
          ? `${(jobRow.originalFilenames[0] ?? orderRow.pickupCode.replace("#", "")).replace(/\.(docx|pptx|xlsx)$/i, "")}.pdf`
          : `${orderRow.pickupCode.replace("#", "")}-gop-anh.pdf`;
    return { key: jobRow.r2PrintPdfKey, filename };
  }

  if (index < 0 || index >= jobRow.r2OriginalKeys.length) {
    return { error: "Chỉ mục tệp gốc không hợp lệ.", status: 400 };
  }
  return {
    key: jobRow.r2OriginalKeys[index],
    filename: jobRow.originalFilenames[index] ?? "document",
  };
}
