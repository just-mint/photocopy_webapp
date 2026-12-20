import { balanceFor } from "@/domain/balance";
import crypto from "node:crypto";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import QRCode from "qrcode";
import { z } from "zod";
import { batchCredentials, hashBatchKeys, OrderInputError } from "./upload-batch";
import { generateOrderAccessToken, hashOrderAccessToken } from "@/auth/order-access";
import type { AppDatabase } from "@/db/bootstrap";
import { orders, pricingRules, printJobs, shopSettings, uploadBatches } from "@/db/schema";
import {
  MAX_FILES_PER_IMAGE_JOB,
  MAX_FILE_SIZE_BYTES,
  MAX_PRINT_JOBS_PER_ORDER,
  classifyFile,
  normalizeVietnamPhone,
} from "@/domain/files";
import { inspectOfficeBuffer } from "@/domain/office-metadata";
import {
  formatPickupCode,
  getBusinessDateVietnam,
  getDayLetter,
} from "@/domain/pickup-code";
import {
  DEFAULT_PRICING_RULES,
  calculateOrderQuote,
  type OrderQuote,
} from "@/domain/pricing";
import type { OrderChannel, OrderStatus, PrintJobSpec } from "@/domain/types";
import {
  buildVietQrPayload,
  findBankName,
  formatTransferMemo,
} from "@/domain/vietqr";
import type { FileStorage } from "@/storage";
import {
  convertOfficeBufferToPdf,
  type ConvertOfficeOptions,
} from "./office-converter";
import {
  applyBindingGutterToPdf,
  bundleImagesToA4Pdf,
  countPdfPages,
} from "./pdf-bundler";

export const createJobInputSchema = z.object({
  jobKind: z.enum(["pdf", "office", "image_bundle"]),
  storageKeys: z
    .array(z.string().min(1))
    .min(1)
    .max(MAX_FILES_PER_IMAGE_JOB),
  originalFilenames: z
    .array(z.string().min(1))
    .min(1)
    .max(MAX_FILES_PER_IMAGE_JOB),
  totalSizeBytes: z
    .number()
    .int()
    .min(1)
    .max(MAX_FILE_SIZE_BYTES * MAX_FILES_PER_IMAGE_JOB),
  detectedPages: z.number().int().min(1).max(10000).nullable().optional(),
  copies: z.number().int().min(1).max(999).default(1),
  colorMode: z.enum(["bw", "color"]).default("bw"),
  sides: z.enum(["simplex", "duplex"]).default("duplex"),
  paperSize: z.enum(["A4", "A3", "A5"]).default("A4"),
  paperOrientation: z.enum(["auto", "portrait", "landscape"]).default("auto"),
  coverType: z
    .enum(["none", "clear_plastic", "colored_cardstock", "thick_cardstock"])
    .default("none"),
  pageRange: z.string().trim().max(120).default("all"),
  pagesPerSide: z.union([z.literal(1), z.literal(2)]).default(1),
  finishing: z
    .enum(["none", "staple", "tape_bind", "spiral_bind", "laminate"])
    .default("none"),
  bindingGutter: z.boolean().default(false),
  customerNote: z.string().trim().max(500).nullable().optional(),
});

export const createOrderInputSchema = z.object({
  customerName: z
    .string()
    .trim()
    .min(1, "Vui lòng nhập tên khách hàng.")
    .max(60, "Tên khách hàng tối đa 60 ký tự."),
  customerPhone: z
    .string()
    .trim()
    .transform((val, ctx) => {
      const normalized = normalizeVietnamPhone(val);
      if (!normalized) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Số điện thoại phải gồm 10 chữ số (bắt đầu bằng số 0).",
        });
        return z.NEVER;
      }
      return normalized;
    }),
  orderChannel: z.enum(["direct", "remote"]).default("remote"),
  jobs: z
    .array(createJobInputSchema)
    .min(1, "Vui lòng tải lên ít nhất 1 tệp in.")
    .max(
      MAX_PRINT_JOBS_PER_ORDER,
      `Tối đa ${MAX_PRINT_JOBS_PER_ORDER} mục in trong mỗi đơn.`,
    ),
});

export type CreateOrderInput = z.infer<typeof createOrderInputSchema>;

function isSafeUploadKey(key: string): boolean {
  return key.startsWith("uploads/") && !key.includes("..");
}

function isPickupCodeCollision(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const dbError = error as { code?: string; constraint?: string; cause?: unknown };
  if (dbError.code === "23505") {
    return dbError.constraint === "orders_business_date_pickup_code_idx";
  }
  return dbError.cause ? isPickupCodeCollision(dbError.cause) : false;
}

function extractMaxSequenceForDay(
  existingCodes: string[],
  dayLetter: string,
): number {
  const regex = new RegExp(`^#${dayLetter}(\\d+)$`);
  let maxSeq = 0;
  for (const code of existingCodes) {
    const match = regex.exec(code);
    if (match) {
      const seq = Number(match[1]);
      if (Number.isInteger(seq) && seq > maxSeq) {
        maxSeq = seq;
      }
    }
  }
  return maxSeq;
}

export interface CreatedOrderResult {
  order: typeof orders.$inferSelect;
  printJobs: Array<typeof printJobs.$inferSelect>;
  rawAccessToken: string;
  quote: OrderQuote;
}

const proofMessage = "Phiên tải tệp không hợp lệ hoặc đã hết hạn. Vui lòng tải lại tệp.";
const submissionSchema = createOrderInputSchema.extend({
  uploadProof: z.string({ required_error: proofMessage, invalid_type_error: proofMessage })
    .regex(/^[a-f0-9]{64}$/, proofMessage),
});

type OrderDeps = { db: AppDatabase; storage: FileStorage };

export async function submitUploadedOrder(
  deps: OrderDeps,
  body: unknown,
  customerAccountId: string | null,
  beforeCreate?: (phone: string) => Promise<void>,
) {
  const { uploadProof, ...input } = submissionSchema.parse(body);
  const keys = input.jobs.flatMap((job) => job.storageKeys);
  const batchHash = hashBatchKeys(keys);
  const { proofHash, rawToken } = batchCredentials(uploadProof, customerAccountId);
  const [batch] = await deps.db.select().from(uploadBatches).where(and(
    eq(uploadBatches.batchHash, batchHash),
    eq(uploadBatches.proofHash, proofHash),
    gt(uploadBatches.expiresAt, sql`clock_timestamp()`),
  ));
  if (!batch) throw new OrderInputError(proofMessage, 410);

  const hashPayload = {
    ...input,
    jobs: input.jobs.map((job) => {
      if (job.paperOrientation === "auto") {
        const { paperOrientation: _omitted, ...legacyJob } = job;
        void _omitted;
        return legacyJob;
      }
      return job;
    }),
  };
  const submissionHash = crypto
    .createHash("sha256")
    .update(JSON.stringify(hashPayload))
    .digest("hex");

  async function findPrevious() {
    const [order] = await deps.db.select().from(orders)
      .where(eq(orders.uploadBatchHash, batchHash));
    if (!order) return null;
    if (order.submissionHash !== submissionHash ||
        order.customerAccountId !== customerAccountId ||
        order.accessTokenHash !== hashOrderAccessToken(rawToken)) {
      throw new OrderInputError("Các tệp này đã được dùng cho đơn khác.", 409);
    }
    return { order, rawAccessToken: rawToken, printJobs: [], replay: true };
  }

  if (batch.claimed) {
    const previous = await findPrevious();
    if (previous) return previous;
    throw new OrderInputError(proofMessage, 410);
  }

  try {
    await beforeCreate?.(input.customerPhone);
    const created = await persistOrder(deps, input, {
      customerAccountId, batchHash, submissionHash, rawToken, proofHash,
    });
    return { ...created, replay: false };
  } catch (error) {
    const winner = await findPrevious();
    if (winner) return winner;
    throw error;
  }
}

// Trusted callers that prepare files directly still use the unique batch index.
export async function createOrder(
  deps: OrderDeps,
  rawInput: unknown,
  options?: {
    customerAccountId?: string | null;
    converterOptions?: ConvertOfficeOptions;
  },
): Promise<CreatedOrderResult> {
  const input = createOrderInputSchema.parse(rawInput);
  return persistOrder(deps, input, {
    ...options,
    batchHash: hashBatchKeys(input.jobs.flatMap((job) => job.storageKeys)),
    submissionHash: crypto.createHash("sha256").update(JSON.stringify(input)).digest("hex"),
    rawToken: generateOrderAccessToken().rawToken,
  });
}

async function persistOrder(
  deps: OrderDeps,
  input: CreateOrderInput,
  options: {
    customerAccountId?: string | null;
    converterOptions?: ConvertOfficeOptions;
    batchHash: string;
    submissionHash: string;
    rawToken: string;
    proofHash?: string;
  },
): Promise<CreatedOrderResult> {
  const businessDate = getBusinessDateVietnam();
  const dayLetter = getDayLetter(businessDate);
  const createdBundledKeys: string[] = [];

  try {
    const preparedJobs: Array<{
      spec: PrintJobSpec;
      inputJob: CreateOrderInput["jobs"][number];
      r2PrintPdfKey: string | null;
      authoritativePages: number | null;
    }> = [];

    for (const job of input.jobs) {
      if (job.storageKeys.length !== job.originalFilenames.length) {
        throw new OrderInputError("Số lượng tệp và khóa lưu trữ không khớp.");
      }

      for (let i = 0; i < job.storageKeys.length; i++) {
        const key = job.storageKeys[i];
        const filename = job.originalFilenames[i];
        if (!isSafeUploadKey(key)) {
          throw new OrderInputError(`Khóa lưu trữ không hợp lệ: "${key}".`);
        }
        const classified = classifyFile(filename);
        if (!classified.allowed || classified.jobKind !== job.jobKind) {
          throw new OrderInputError(
            `Tệp "${filename}" không phù hợp với loại mục in "${job.jobKind}".`,
          );
        }
      }

      if (job.jobKind === "pdf") {
        if (job.storageKeys.length !== 1) {
          throw new OrderInputError("Mỗi mục in PDF chỉ chứa 1 tệp PDF.");
        }
        const pdfKey = job.storageKeys[0];
        const pdfBytes = await deps.storage.getObject(pdfKey);
        const counted = await countPdfPages(pdfBytes);
        if (!counted) {
          throw new OrderInputError("Không đọc được PDF. Vui lòng gửi tệp hợp lệ, mở được mà không cần mật khẩu.");
        }
        const authoritativePages = counted;

        let r2PrintPdfKey = pdfKey;
        if (job.bindingGutter) {
          try {
            const gutterBytes = await applyBindingGutterToPdf(pdfBytes, {
              sides: job.sides,
              pageRange: job.pageRange,
              pagesPerSide: job.pagesPerSide,
            });
            const gutterKey = `bundled/${businessDate}/${crypto.randomUUID()}-gutter.pdf`;
            await deps.storage.putObject(
              gutterKey,
              gutterBytes,
              "application/pdf",
            );
            createdBundledKeys.push(gutterKey);
            r2PrintPdfKey = gutterKey;
          } catch {
            // Encrypted or unmodifiable PDF falls back cleanly to original PDF
            r2PrintPdfKey = pdfKey;
          }
        }

        preparedJobs.push({
          inputJob: job,
          r2PrintPdfKey,
          authoritativePages,
          spec: {
            jobKind: "pdf",
            detectedPages: authoritativePages,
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
          },
        });
      } else if (job.jobKind === "image_bundle") {
        const images = await Promise.all(
          job.storageKeys.map(async (key, idx) => ({
            filename: job.originalFilenames[idx],
            bytes: await deps.storage.getObject(key),
          })),
        );
        const bundled = await bundleImagesToA4Pdf(images, {
          paperOrientation: job.paperOrientation,
        });
        let pdfBytesToSave = bundled.pdfBytes;
        if (job.bindingGutter) {
          try {
            pdfBytesToSave = await applyBindingGutterToPdf(bundled.pdfBytes, {
              sides: job.sides,
              pageRange: job.pageRange,
              pagesPerSide: job.pagesPerSide,
            });
          } catch {
            pdfBytesToSave = bundled.pdfBytes;
          }
        }
        const bundledKey = `bundled/${businessDate}/${crypto.randomUUID()}.pdf`;
        await deps.storage.putObject(
          bundledKey,
          pdfBytesToSave,
          "application/pdf",
        );
        createdBundledKeys.push(bundledKey);

        preparedJobs.push({
          inputJob: job,
          r2PrintPdfKey: bundledKey,
          authoritativePages: bundled.pageCount,
          spec: {
            jobKind: "image_bundle",
            detectedPages: bundled.pageCount,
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
          },
        });
      } else {
        if (job.storageKeys.length !== 1) {
          throw new OrderInputError(
            "Mỗi mục in Word/PowerPoint/Excel chỉ chứa 1 tệp.",
          );
        }
        const key = job.storageKeys[0];
        const exists = await deps.storage.exists(key);
        if (!exists) {
          throw new Error(
            `Không tìm thấy tệp "${job.originalFilenames[0]}" trong kho lưu trữ.`,
          );
        }
        let authoritativePages: number | null = job.detectedPages ?? null;
        let r2PrintPdfKey: string | null = null;
        if (job.totalSizeBytes <= 50 * 1024 * 1024) {
          try {
            const officeBytes = await deps.storage.getObject(key);
            const converted = await convertOfficeBufferToPdf(
              officeBytes,
              job.originalFilenames[0],
              options?.converterOptions,
            );
            if (converted.ok) {
              authoritativePages = converted.pageCount;
              let pdfBytesToSave = converted.pdfBytes;
              if (job.bindingGutter) {
                try {
                  pdfBytesToSave = await applyBindingGutterToPdf(
                    pdfBytesToSave,
                    {
                      sides: job.sides,
                      pageRange: job.pageRange,
                      pagesPerSide: job.pagesPerSide,
                    },
                  );
                } catch {
                  pdfBytesToSave = converted.pdfBytes;
                }
              }
              const convertedKey = `bundled/${businessDate}/${crypto.randomUUID()}-office.pdf`;
              await deps.storage.putObject(
                convertedKey,
                pdfBytesToSave,
                "application/pdf",
              );
              createdBundledKeys.push(convertedKey);
              r2PrintPdfKey = convertedKey;
            } else {
              const inspected = await inspectOfficeBuffer(
                officeBytes,
                job.originalFilenames[0],
              );
              authoritativePages =
                inspected.pageCount ?? job.detectedPages ?? null;
            }
          } catch {
            authoritativePages = job.detectedPages ?? null;
          }
        }
        preparedJobs.push({
          inputJob: job,
          r2PrintPdfKey,
          authoritativePages,
          spec: {
            jobKind: "office",
            detectedPages: authoritativePages,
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
          },
        });
      }
    }

    const [[settingsRow], [pricingRow]] = await Promise.all([
      deps.db
        .select({
          depositThresholdVnd: shopSettings.depositThresholdVnd,
          roundingUnitVnd: shopSettings.roundingUnitVnd,
        })
        .from(shopSettings)
        .where(eq(shopSettings.id, 1))
        .limit(1),
      deps.db
        .select({ rules: pricingRules.rules })
        .from(pricingRules)
        .where(eq(pricingRules.id, 1))
        .limit(1),
    ]);

    const rules = pricingRow?.rules ?? DEFAULT_PRICING_RULES;
    const roundingUnitVnd = settingsRow?.roundingUnitVnd ?? 1000;
    const depositThresholdVnd = settingsRow?.depositThresholdVnd ?? 50000;

    const quote = calculateOrderQuote(
      preparedJobs.map((p) => p.spec),
      rules,
      { roundingUnitVnd, depositThresholdVnd },
    );

    const rawToken = options.rawToken;
    const tokenHash = hashOrderAccessToken(rawToken);
    const requiresDeposit =
      input.orderChannel === "remote" && quote.requiresDeposit &&
      quote.estimatedPriceVnd > 0 && quote.jobQuotes.every(line => line.totalSheets !== null);
    const effectiveQuote: OrderQuote = {
      ...quote,
      requiresDeposit,
    };
    const initialStatus: OrderStatus = requiresDeposit
      ? "awaiting_deposit"
      : "queued";
    const phoneLast4 = input.customerPhone.slice(-4);

    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const result = await deps.db.transaction(async (tx) => {
          if (options.proofHash) {
            const [claimed] = await tx.update(uploadBatches)
              .set({ claimed: true })
              .where(and(
                eq(uploadBatches.batchHash, options.batchHash),
                eq(uploadBatches.proofHash, options.proofHash),
                eq(uploadBatches.claimed, false),
                gt(uploadBatches.expiresAt, sql`clock_timestamp()`),
              ))
              .returning({ hash: uploadBatches.batchHash });
            if (!claimed) throw new OrderInputError(proofMessage, 410);
          }

          const existingForDay = await tx
            .select({ pickupCode: orders.pickupCode })
            .from(orders)
            .where(eq(orders.businessDate, businessDate));

          const nextSeq =
            extractMaxSequenceForDay(
              existingForDay.map((row) => row.pickupCode),
              dayLetter,
            ) + 1;
          const pickupCode = formatPickupCode(dayLetter, nextSeq);

          const [insertedOrder] = await tx
            .insert(orders)
            .values({
              pickupCode,
              businessDate,
              customerName: input.customerName,
              customerPhone: input.customerPhone,
              phoneLast4,
              accessTokenHash: tokenHash,
              uploadBatchHash: options.batchHash,
              submissionHash: options.submissionHash,
              orderChannel: input.orderChannel,
              customerAccountId: options?.customerAccountId ?? null,
              status: initialStatus,
              isPriceEstimate: effectiveQuote.isPriceEstimate,
              estimatedPriceVnd: effectiveQuote.estimatedPriceVnd,
              finalPriceVnd: null,
              paymentMethod: "none",
              depositPaid: false,
            })
            .returning();

          const insertedJobs = await tx
            .insert(printJobs)
            .values(
              preparedJobs.map((item, idx) => ({
                orderId: insertedOrder.id,
                sortOrder: idx,
                jobKind: item.inputJob.jobKind,
                originalFilenames: item.inputJob.originalFilenames,
                r2OriginalKeys: item.inputJob.storageKeys,
                r2PrintPdfKey: item.r2PrintPdfKey,
                totalSizeBytes: item.inputJob.totalSizeBytes,
                detectedPages: item.authoritativePages,
                copies: item.inputJob.copies,
                colorMode: item.inputJob.colorMode,
                sides: item.inputJob.sides,
                paperSize: item.inputJob.paperSize,
                paperOrientation: item.inputJob.paperOrientation,
                coverType: item.inputJob.coverType,
                pageRange: item.inputJob.pageRange,
                pagesPerSide: item.inputJob.pagesPerSide,
                finishing: item.inputJob.finishing,
                bindingGutter: item.inputJob.bindingGutter,
                customerNote: item.inputJob.customerNote ?? null,
                jobPriceVnd: quote.jobQuotes[idx].jobPriceVnd,
              })),
            )
            .returning();

          return { order: insertedOrder, printJobs: insertedJobs };
        });

        return {
          order: result.order,
          printJobs: result.printJobs,
          rawAccessToken: rawToken,
          quote: effectiveQuote,
        };
      } catch (err) {
        if (isPickupCodeCollision(err) && attempt < 4) {
          continue;
        }
        throw err;
      }
    }

    throw new Error("Không thể cấp mã lấy đơn mới. Vui lòng thử lại.");
  } catch (err) {
    if (createdBundledKeys.length > 0) {
      await deps.storage.deleteObjects(createdBundledKeys).catch(() => {});
    }
    throw err;
  }
}

export type CancelOrderResult =
  | { ok: true; order: typeof orders.$inferSelect }
  | { ok: false; reason: "not_found" }
  | { ok: false; reason: "already_started"; status: OrderStatus };

export async function cancelOrderByCustomer(
  deps: { db: AppDatabase },
  orderId: string,
): Promise<CancelOrderResult> {
  const [existing] = await deps.db
    .select()
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);

  if (!existing) {
    return { ok: false, reason: "not_found" };
  }

  if (existing.status !== "queued" && existing.status !== "awaiting_deposit") {
    return { ok: false, reason: "already_started", status: existing.status };
  }

  const [updated] = await deps.db
    .update(orders)
    .set({
      status: "cancelled",
      closedAt: new Date(),
    })
    .where(and(eq(orders.id, orderId), eq(orders.status, existing.status)))
    .returning();

  if (!updated) {
    const [current] = await deps.db.select({ status: orders.status })
      .from(orders).where(eq(orders.id, orderId));
    if (!current) return { ok: false, reason: "not_found" };
    return { ok: false, reason: "already_started", status: current.status };
  }
  return { ok: true, order: updated };
}

export interface AuthorizedOrderDetails {
  order: {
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
    paymentMethod: string;
    depositPaid: boolean;
    operatorNote: string | null;
    createdAt: string;
    closedAt: string | null;
  };
  printJobs: Array<{
    id: string;
    sortOrder: number;
    jobKind: string;
    originalFilenames: string[];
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
  }>;
  canCancel: boolean;
  payment: {
    amountVnd: number;
    depositAmountVnd: number | null;
    refundVnd: number;
    needsReview: boolean;
    pendingPrice: boolean;
    transferMemo: string;
    bankBin: string;
    bankShortName: string;
    bankAccountNo: string;
    bankAccountName: string;
    vietQrPayload: string;
    vietQrDataUrl: string | null;
    hasBankConfigured: boolean;
  };
}

export async function getAuthorizedOrderDetails(
  db: AppDatabase,
  orderId: string,
): Promise<AuthorizedOrderDetails | null> {
  const [[orderRow], jobRows, [settingsRow]] = await Promise.all([
    db.select().from(orders).where(eq(orders.id, orderId)).limit(1),
    db
      .select()
      .from(printJobs)
      .where(eq(printJobs.orderId, orderId))
      .orderBy(asc(printJobs.sortOrder)),
    db
      .select({
        bankBin: shopSettings.bankBin,
        bankAccountNo: shopSettings.bankAccountNo,
        bankAccountName: shopSettings.bankAccountName,
      })
      .from(shopSettings)
      .where(eq(shopSettings.id, 1))
      .limit(1),
  ]);

  if (!orderRow) {
    return null;
  }

  const balance = balanceFor(orderRow.finalPriceVnd ?? orderRow.estimatedPriceVnd, orderRow);
  const pendingPrice = orderRow.finalPriceVnd === null && jobRows.some(job => job.detectedPages === null);
  const closed = orderRow.status === "cancelled" || orderRow.status === "picked_up";
  const amountVnd = closed || pendingPrice || orderRow.paymentMethod !== "none" ? 0 : balance.dueVnd;
  const transferMemo = formatTransferMemo(orderRow.pickupCode);
  const bankBin = settingsRow?.bankBin ?? "";
  const bankAccountNo = settingsRow?.bankAccountNo ?? "";
  const bankAccountName = settingsRow?.bankAccountName ?? "";
  const hasBankConfigured = Boolean(bankBin.trim() && bankAccountNo.trim());
  const isUnpaid = amountVnd > 0;

  const vietQrPayload =
    hasBankConfigured && isUnpaid
      ? buildVietQrPayload({
          bankBin,
          bankAccountNo,
          amountVnd,
          description: transferMemo,
        })
      : "";

  const vietQrDataUrl = vietQrPayload
    ? await QRCode.toDataURL(vietQrPayload, { width: 280, margin: 1 })
    : null;

  return {
    order: {
      id: orderRow.id,
      pickupCode: orderRow.pickupCode,
      businessDate: orderRow.businessDate,
      customerName: orderRow.customerName,
      customerPhone: orderRow.customerPhone,
      orderChannel: orderRow.orderChannel,
      status: orderRow.status,
      isPriceEstimate: orderRow.isPriceEstimate,
      estimatedPriceVnd: orderRow.estimatedPriceVnd,
      finalPriceVnd: orderRow.finalPriceVnd,
      paymentMethod: orderRow.paymentMethod,
      depositPaid: orderRow.depositPaid,
      operatorNote: orderRow.operatorNote,
      createdAt: orderRow.createdAt.toISOString(),
      closedAt: orderRow.closedAt ? orderRow.closedAt.toISOString() : null,
    },
    printJobs: jobRows.map((job) => ({
      id: job.id,
      sortOrder: job.sortOrder,
      jobKind: job.jobKind,
      originalFilenames: job.originalFilenames,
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
    })),
    canCancel:
      orderRow.status === "queued" || orderRow.status === "awaiting_deposit",
    payment: {
      amountVnd,
      depositAmountVnd: orderRow.depositAmountVnd,
      pendingPrice,
      needsReview: balance.needsReview,
      refundVnd: closed || pendingPrice ? 0 : balance.refundVnd,
      transferMemo,
      bankBin,
      bankShortName: bankBin ? findBankName(bankBin) : "",
      bankAccountNo,
      bankAccountName,
      vietQrPayload,
      vietQrDataUrl,
      hasBankConfigured,
    },
  };
}
