import crypto from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, lt, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "@/db/bootstrap";
import {
  orders,
  printDispatches,
  printJobs,
  shopPrinters,
  shopSettings,
} from "@/db/schema";
import { parsePageRange } from "@/domain/pricing";
import {
  buildSumatraPrintSettings,
  isAgentOnline,
  normalizeSumatraPageRange,
  resolveDuplexEdgeForJob,
  type AgentOnlineStatus,
  type PrinterOption,
} from "@/domain/print-dispatch";
import type {
  ColorMode,
  DuplexEdge,
  PagesPerSide,
  PaperOrientation,
  PaperSize,
  PrintDispatchKind,
  PrintDispatchStatus,
  PrinterCapability,
  SidesMode,
} from "@/domain/types";
import { getFileStorage } from "@/storage";
import { resolveJobFileKey } from "./counter";

export interface JobDispatchSummary {
  id: string;
  kind: PrintDispatchKind;
  jobId: string | null;
  orderId: string | null;
  printerId: string | null;
  printerName: string;
  printerDisplayName: string;
  status: PrintDispatchStatus;
  copies: number;
  colorMode: ColorMode;
  sides: SidesMode;
  duplexEdge: DuplexEdge;
  paperSize: PaperSize;
  paperOrientation: PaperOrientation;
  pageRange: string;
  pagesPerSide: PagesPerSide;
  estimatedSheets: number;
  errorMessage: string | null;
  createdAt: string;
  claimedAt: string | null;
  completedAt: string | null;
}

export interface ClaimedPrintDispatch {
  id: string;
  kind: PrintDispatchKind;
  orderId: string | null;
  pickupCode: string;
  jobId: string | null;
  filename: string;
  downloadUrl: string | null;
  printerName: string;
  printerDisplayName: string;
  copies: number;
  colorMode: ColorMode;
  sides: SidesMode;
  duplexEdge: DuplexEdge;
  paperSize: PaperSize;
  paperOrientation: PaperOrientation;
  pageRange: string;
  pagesPerSide: PagesPerSide;
  sumatraSettings: string;
  createdAt: string;
}

const STALE_PRINTING_TIMEOUT_MS = 3 * 60 * 1000;

function isPgUniqueViolation(err: unknown, constraintName?: string): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as {
    code?: string;
    constraint?: string;
    cause?: { code?: string; constraint?: string };
  };
  const code = e.code ?? e.cause?.code;
  if (code !== "23505") return false;
  if (!constraintName) return true;
  const constraint = e.constraint ?? e.cause?.constraint ?? "";
  return constraint.includes(constraintName);
}

export function hashPrintAgentToken(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  } catch {
    return false;
  }
}

export async function generatePrintAgentToken(
  db: AppDatabase,
): Promise<{ token: string }> {
  const token = `pa_${crypto.randomBytes(24).toString("hex")}`;
  const hash = hashPrintAgentToken(token);
  await db
    .update(shopSettings)
    .set({
      printAgentTokenHash: hash,
      updatedAt: new Date(),
    })
    .where(eq(shopSettings.id, 1));
  return { token };
}

/**
 * Verifies Bearer token. Once a DB token is configured (generated/rotated by owner),
 * it takes strict precedence over PRINT_AGENT_TOKEN env var so rotation immediately
 * revokes any older credential.
 */
export async function verifyPrintAgentToken(
  db: AppDatabase,
  rawAuthHeader: string | null,
): Promise<boolean> {
  if (!rawAuthHeader) return false;
  const match = /^Bearer\s+(.+)$/i.exec(rawAuthHeader.trim());
  const presented = match?.[1]?.trim();
  if (!presented || presented.length < 16) return false;

  const presentedHash = hashPrintAgentToken(presented);

  const [settings] = await db
    .select({ tokenHash: shopSettings.printAgentTokenHash })
    .from(shopSettings)
    .where(eq(shopSettings.id, 1))
    .limit(1);

  if (settings?.tokenHash) {
    return timingSafeHexEqual(presentedHash, settings.tokenHash);
  }

  const envToken = process.env.PRINT_AGENT_TOKEN?.trim();
  if (envToken && envToken.length >= 16) {
    return timingSafeHexEqual(presentedHash, hashPrintAgentToken(envToken));
  }

  return false;
}

function mapDispatchRow(
  row: typeof printDispatches.$inferSelect,
): JobDispatchSummary {
  return {
    id: row.id,
    kind: row.kind,
    jobId: row.jobId,
    orderId: row.orderId,
    printerId: row.printerId,
    printerName: row.printerName,
    printerDisplayName: row.printerDisplayName,
    status: row.status,
    copies: row.copies,
    colorMode: row.colorMode,
    sides: row.sides,
    duplexEdge: row.duplexEdge,
    paperSize: row.paperSize,
    paperOrientation: row.paperOrientation,
    pageRange: row.pageRange,
    pagesPerSide: row.pagesPerSide,
    estimatedSheets: row.estimatedSheets,
    errorMessage: row.errorMessage,
    createdAt: row.createdAt.toISOString(),
    claimedAt: row.claimedAt ? row.claimedAt.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  };
}

/**
 * Transitions stale `printing` dispatches (> 3 minutes without completion) to `unknown`
 * so operators know to inspect physical output before deciding whether to reprint.
 */
export async function recoverStalePrintDispatches(
  db: AppDatabase,
  now: Date = new Date(),
): Promise<number> {
  const staleBefore = new Date(now.getTime() - STALE_PRINTING_TIMEOUT_MS);
  const updated = await db
    .update(printDispatches)
    .set({
      status: "unknown",
      errorMessage:
        "Quá 3 phút không nhận được phản hồi từ Print Agent. Hãy kiểm tra khay giấy máy in trước khi in lại.",
      completedAt: now,
    })
    .where(
      and(
        eq(printDispatches.status, "printing"),
        lt(printDispatches.claimedAt, staleBefore),
      ),
    )
    .returning({ id: printDispatches.id });
  return updated.length;
}

export async function getPrintAgentOverview(db: AppDatabase): Promise<{
  agent: AgentOnlineStatus;
  printers: PrinterOption[];
}> {
  const [[settings], printerRows, activeDispatches] = await Promise.all([
    db
      .select({
        tokenHash: shopSettings.printAgentTokenHash,
        lastSeenAt: shopSettings.printAgentLastSeenAt,
        host: shopSettings.printAgentHost,
        version: shopSettings.printAgentVersion,
      })
      .from(shopSettings)
      .where(eq(shopSettings.id, 1))
      .limit(1),
    db
      .select()
      .from(shopPrinters)
      .orderBy(asc(shopPrinters.sortOrder), asc(shopPrinters.displayName)),
    db
      .select({
        printerName: printDispatches.printerName,
        estimatedSheets: printDispatches.estimatedSheets,
      })
      .from(printDispatches)
      .where(inArray(printDispatches.status, ["pending", "printing"])),
  ]);

  const workloadByPrinter = new Map<
    string,
    { jobs: number; sheets: number }
  >();
  for (const d of activeDispatches) {
    const cur = workloadByPrinter.get(d.printerName) ?? { jobs: 0, sheets: 0 };
    cur.jobs += 1;
    cur.sheets += Math.max(1, d.estimatedSheets);
    workloadByPrinter.set(d.printerName, cur);
  }

  const envConfigured = Boolean(process.env.PRINT_AGENT_TOKEN?.trim());
  const configured = Boolean(settings?.tokenHash) || envConfigured;
  const lastSeenAt = settings?.lastSeenAt ?? null;
  const agentOnline = isAgentOnline(lastSeenAt);

  return {
    agent: {
      configured,
      online: agentOnline,
      lastSeenAt: lastSeenAt ? lastSeenAt.toISOString() : null,
      host: settings?.host ?? "",
      version: settings?.version ?? "",
    },
    printers: printerRows.map((row) => {
      const workload = workloadByPrinter.get(row.systemName) ?? {
        jobs: 0,
        sheets: 0,
      };
      return {
        id: row.id,
        systemName: row.systemName,
        displayName: row.displayName,
        capability: row.capability,
        supportsA3: row.supportsA3,
        supportsDuplex: row.supportsDuplex,
        portraitDuplexEdge: row.portraitDuplexEdge,
        landscapeDuplexEdge: row.landscapeDuplexEdge,
        isDefaultBw: row.isDefaultBw,
        isDefaultColor: row.isDefaultColor,
        isEnabled: row.isEnabled,
        isHidden: row.isHidden,
        isOnline: agentOnline ? row.isOnline : false,
        spoolerQueueCount: agentOnline ? row.spoolerQueueCount : 0,
        pendingJobsCount: workload.jobs,
        pendingSheetsEstimate: workload.sheets,
        sortOrder: row.sortOrder,
        lastSeenAt: row.lastSeenAt ? row.lastSeenAt.toISOString() : null,
      };
    }),
  };
}

export const agentHeartbeatSchema = z.object({
  host: z.string().trim().max(120).optional().default(""),
  version: z.string().trim().max(40).optional().default("1.0.0"),
  dryRun: z.boolean().optional().default(false),
  printers: z
    .array(
      z.object({
        systemName: z.string().trim().min(1).max(200),
        isOnline: z.boolean().optional().default(true),
        isColor: z.boolean().optional(),
        supportsDuplex: z.boolean().optional(),
        supportsA3: z.boolean().optional(),
        spoolerQueueCount: z.number().int().min(0).max(9999).optional().default(0),
      }),
    )
    .max(50)
    .optional()
    .default([]),
});

export type AgentHeartbeatInput = z.infer<typeof agentHeartbeatSchema>;

export async function recordAgentHeartbeat(
  db: AppDatabase,
  rawInput: unknown,
): Promise<
  | { ok: true; printerCount: number; isOpen: boolean; dryRun: boolean }
  | { ok: false; error: string }
> {
  const parsed = agentHeartbeatSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Dữ liệu heartbeat không hợp lệ.",
    };
  }

  const { host, version, dryRun, printers } = parsed.data;
  const [settingsRow] = await db
    .select({ isOpen: shopSettings.isOpen })
    .from(shopSettings)
    .where(eq(shopSettings.id, 1))
    .limit(1);

  // Dry-run validates auth and connectivity without advertising itself as a live production agent
  if (dryRun) {
    return {
      ok: true,
      printerCount: printers.length,
      isOpen: settingsRow?.isOpen ?? true,
      dryRun: true,
    };
  }

  const now = new Date();
  await recoverStalePrintDispatches(db, now);

  await db
    .update(shopSettings)
    .set({
      printAgentLastSeenAt: now,
      printAgentHost: host,
      printAgentVersion: version,
    })
    .where(eq(shopSettings.id, 1));

  const existingRows = await db.select().from(shopPrinters);
  const existingByName = new Map(existingRows.map((p) => [p.systemName, p]));
  const seenNames = new Set<string>();
  let nextSort = existingRows.length;

  for (const reported of printers) {
    seenNames.add(reported.systemName);
    const existing = existingByName.get(reported.systemName);
    if (existing) {
      // Preserve owner-configured displayName, capability, isEnabled, isHidden, and duplex edges
      await db
        .update(shopPrinters)
        .set({
          isOnline: reported.isOnline,
          spoolerQueueCount: reported.spoolerQueueCount,
          lastSeenAt: now,
          updatedAt: now,
        })
        .where(eq(shopPrinters.id, existing.id));
    } else {
      const isRicoh = /ricoh/i.test(reported.systemName);
      const capability: PrinterCapability = reported.isColor ? "color" : "bw";
      await db.insert(shopPrinters).values({
        systemName: reported.systemName,
        displayName: reported.systemName,
        capability,
        supportsA3: isRicoh ? true : (reported.supportsA3 ?? false),
        supportsDuplex: isRicoh ? true : (reported.supportsDuplex ?? true),
        portraitDuplexEdge: "long",
        landscapeDuplexEdge: "short",
        isDefaultBw: false,
        isDefaultColor: false,
        isEnabled: true,
        isHidden: false,
        isOnline: reported.isOnline,
        spoolerQueueCount: reported.spoolerQueueCount,
        sortOrder: nextSort++,
        lastSeenAt: now,
        updatedAt: now,
      });
    }
  }

  // Mark previously known printers not in this heartbeat as offline
  for (const existing of existingRows) {
    if (!seenNames.has(existing.systemName) && existing.isOnline) {
      await db
        .update(shopPrinters)
        .set({ isOnline: false, spoolerQueueCount: 0, updatedAt: now })
        .where(eq(shopPrinters.id, existing.id));
    }
  }

  return {
    ok: true,
    printerCount: printers.length,
    isOpen: settingsRow?.isOpen ?? true,
    dryRun: false,
  };
}

export const upsertPrintersSchema = z.object({
  printers: z
    .array(
      z.object({
        id: z.string().uuid().optional(),
        systemName: z
          .string()
          .trim()
          .min(1, "Tên máy in Windows không được trống.")
          .max(200),
        displayName: z
          .string()
          .trim()
          .min(1, "Tên hiển thị không được trống.")
          .max(120),
        capability: z.enum(["bw", "color"]),
        supportsA3: z.boolean(),
        supportsDuplex: z.boolean(),
        portraitDuplexEdge: z.enum(["long", "short"]).optional().default("long"),
        landscapeDuplexEdge: z
          .enum(["long", "short"])
          .optional()
          .default("short"),
        isDefaultBw: z.boolean(),
        isDefaultColor: z.boolean(),
        isEnabled: z.boolean(),
        isHidden: z.boolean().optional().default(false),
        sortOrder: z.number().int().min(0).max(999).optional().default(0),
      }),
    )
    .max(50),
});

export async function saveOwnerPrinters(
  db: AppDatabase,
  rawInput: unknown,
): Promise<
  { ok: true; printers: PrinterOption[] } | { ok: false; error: string }
> {
  const parsed = upsertPrintersSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? "Cấu hình máy in không hợp lệ.",
    };
  }

  let seenDefaultBw = false;
  let seenDefaultColor = false;
  const normalized = parsed.data.printers.map((p, idx) => {
    const isDefaultBw =
      p.isDefaultBw &&
      p.capability === "bw" &&
      !p.isHidden &&
      !seenDefaultBw;
    if (isDefaultBw) seenDefaultBw = true;
    const isDefaultColor =
      p.isDefaultColor &&
      p.capability === "color" &&
      !p.isHidden &&
      !seenDefaultColor;
    if (isDefaultColor) seenDefaultColor = true;
    return {
      ...p,
      isDefaultBw,
      isDefaultColor,
      isEnabled: p.isHidden ? false : p.isEnabled,
      sortOrder: idx,
    };
  });

  const now = new Date();
  await db.transaction(async (tx) => {
    for (const item of normalized) {
      if (item.id) {
        await tx
          .update(shopPrinters)
          .set({
            systemName: item.systemName,
            displayName: item.displayName,
            capability: item.capability,
            supportsA3: item.supportsA3,
            supportsDuplex: item.supportsDuplex,
            portraitDuplexEdge: item.portraitDuplexEdge,
            landscapeDuplexEdge: item.landscapeDuplexEdge,
            isDefaultBw: item.isDefaultBw,
            isDefaultColor: item.isDefaultColor,
            isEnabled: item.isEnabled,
            isHidden: item.isHidden,
            sortOrder: item.sortOrder,
            updatedAt: now,
          })
          .where(eq(shopPrinters.id, item.id));
      } else {
        await tx
          .insert(shopPrinters)
          .values({
            systemName: item.systemName,
            displayName: item.displayName,
            capability: item.capability,
            supportsA3: item.supportsA3,
            supportsDuplex: item.supportsDuplex,
            portraitDuplexEdge: item.portraitDuplexEdge,
            landscapeDuplexEdge: item.landscapeDuplexEdge,
            isDefaultBw: item.isDefaultBw,
            isDefaultColor: item.isDefaultColor,
            isEnabled: item.isEnabled,
            isHidden: item.isHidden,
            isOnline: false,
            spoolerQueueCount: 0,
            sortOrder: item.sortOrder,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: shopPrinters.systemName,
            set: {
              displayName: item.displayName,
              capability: item.capability,
              supportsA3: item.supportsA3,
              supportsDuplex: item.supportsDuplex,
              portraitDuplexEdge: item.portraitDuplexEdge,
              landscapeDuplexEdge: item.landscapeDuplexEdge,
              isDefaultBw: item.isDefaultBw,
              isDefaultColor: item.isDefaultColor,
              isEnabled: item.isEnabled,
              isHidden: item.isHidden,
              sortOrder: item.sortOrder,
              updatedAt: now,
            },
          });
      }
    }
  });

  const overview = await getPrintAgentOverview(db);
  return { ok: true, printers: overview.printers };
}

/**
 * Hides agent-discovered printers (so the next heartbeat won't resurrect them with isEnabled=true),
 * and hard-deletes manually-added printers that have never been reported by an agent.
 */
export async function deleteOrHideOwnerPrinter(
  db: AppDatabase,
  printerId: string,
): Promise<{ ok: true; hidden: boolean } | { ok: false; error: string }> {
  if (!z.string().uuid().safeParse(printerId).success) {
    return { ok: false, error: "Mã máy in không hợp lệ." };
  }

  const [existing] = await db
    .select()
    .from(shopPrinters)
    .where(eq(shopPrinters.id, printerId))
    .limit(1);

  if (!existing) {
    return { ok: true, hidden: false };
  }

  if (existing.lastSeenAt !== null) {
    await db
      .update(shopPrinters)
      .set({
        isHidden: true,
        isEnabled: false,
        isDefaultBw: false,
        isDefaultColor: false,
        updatedAt: new Date(),
      })
      .where(eq(shopPrinters.id, printerId));
    return { ok: true, hidden: true };
  }

  await db.delete(shopPrinters).where(eq(shopPrinters.id, printerId));
  return { ok: true, hidden: false };
}

export async function restoreHiddenPrinters(
  db: AppDatabase,
): Promise<{ ok: true; restoredCount: number }> {
  const restored = await db
    .update(shopPrinters)
    .set({ isHidden: false, isEnabled: true, updatedAt: new Date() })
    .where(eq(shopPrinters.isHidden, true))
    .returning({ id: shopPrinters.id });
  return { ok: true, restoredCount: restored.length };
}

function estimateSheetsForDispatch(input: {
  detectedPages: number | null;
  pageRange: string;
  pagesPerSide: PagesPerSide;
  sides: SidesMode;
  copies: number;
}): number {
  let logicalPages = input.detectedPages ?? 1;
  if (input.detectedPages !== null) {
    const parsed = parsePageRange(input.pageRange, input.detectedPages);
    if (parsed.valid) {
      logicalPages = parsed.pageCount;
    }
  }
  const faces = Math.max(1, Math.ceil(logicalPages / Math.max(1, input.pagesPerSide)));
  const sheetsPerCopy =
    input.sides === "duplex" ? Math.ceil(faces / 2) : faces;
  return Math.max(1, sheetsPerCopy * Math.max(1, input.copies));
}

export const createPrintDispatchSchema = z.object({
  orderId: z.string().uuid(),
  jobId: z.string().uuid(),
  printerId: z.string().uuid("Vui lòng chọn máy in hợp lệ từ danh sách."),
  copies: z.number().int().min(1).max(999).optional(),
  colorMode: z.enum(["bw", "color"]).optional(),
  sides: z.enum(["simplex", "duplex"]).optional(),
  paperSize: z.enum(["A4", "A3", "A5"]).optional(),
  paperOrientation: z.enum(["auto", "portrait", "landscape"]).optional(),
  pageRange: z.string().trim().min(1).max(120).optional(),
  pagesPerSide: z.union([z.literal(1), z.literal(2)]).optional(),
  startOrderPrinting: z.boolean().optional().default(true),
  confirmReprint: z.boolean().optional().default(false),
  allowColorPrinterForBw: z.boolean().optional().default(false),
});

export type CreatePrintDispatchResult =
  | {
      ok: true;
      dispatch: JobDispatchSummary;
      orderTransitionedToPrinting: boolean;
      orderSnapshot?: {
        previousOrder: typeof orders.$inferSelect;
        updatedOrder: typeof orders.$inferSelect;
      };
    }
  | { ok: false; statusCode: 400 | 404 | 409 | 410; error: string };

export async function createPrintDispatch(
  db: AppDatabase,
  rawInput: unknown,
): Promise<CreatePrintDispatchResult> {
  const parsed = createPrintDispatchSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 400,
      error: parsed.error.issues[0]?.message ?? "Yêu cầu in không hợp lệ.",
    };
  }

  const input = parsed.data;

  const [[orderRow], [jobRow], [printerRow]] = await Promise.all([
    db.select().from(orders).where(eq(orders.id, input.orderId)).limit(1),
    db
      .select()
      .from(printJobs)
      .where(
        and(eq(printJobs.id, input.jobId), eq(printJobs.orderId, input.orderId)),
      )
      .limit(1),
    db
      .select()
      .from(shopPrinters)
      .where(eq(shopPrinters.id, input.printerId))
      .limit(1),
  ]);

  if (!orderRow || !jobRow) {
    return {
      ok: false,
      statusCode: 404,
      error: "Không tìm thấy đơn hàng hoặc tệp in.",
    };
  }

  if (orderRow.status === "cancelled") {
    return {
      ok: false,
      statusCode: 409,
      error: "Đơn hàng đã hủy, không thể gửi lệnh in.",
    };
  }

  if (orderRow.filesPurgedAt !== null) {
    return {
      ok: false,
      statusCode: 410,
      error: "Tệp của đơn này đã bị xóa tự động, không thể in lại.",
    };
  }

  // Enforce the same pendingPrice guard as counter order actions
  if (orderRow.finalPriceVnd === null) {
    const [uncounted] = await db
      .select({ id: printJobs.id })
      .from(printJobs)
      .where(
        and(eq(printJobs.orderId, orderRow.id), isNull(printJobs.detectedPages)),
      )
      .limit(1);
    if (uncounted) {
      return {
        ok: false,
        statusCode: 409,
        error: "Cần kiểm tra số trang và lưu giá cuối trước khi gửi lệnh in.",
      };
    }
  }

  if (!jobRow.r2PrintPdfKey) {
    return {
      ok: false,
      statusCode: 409,
      error:
        "Tệp này chưa có bản PDF sẵn sàng in trực tiếp (vui lòng tải file gốc để in thủ công).",
    };
  }

  if (!printerRow) {
    return {
      ok: false,
      statusCode: 404,
      error: "Không tìm thấy máy in đã chọn.",
    };
  }

  if (!printerRow.isEnabled || printerRow.isHidden) {
    return {
      ok: false,
      statusCode: 409,
      error: `Máy in "${printerRow.displayName}" đang bị tắt hoặc ẩn trong cài đặt.`,
    };
  }

  const effectiveCopies = input.copies ?? jobRow.copies;
  const effectiveColorMode = input.colorMode ?? jobRow.colorMode;
  const effectiveSides = input.sides ?? jobRow.sides;
  const effectivePaperSize = input.paperSize ?? jobRow.paperSize;
  const effectiveOrientation = input.paperOrientation ?? jobRow.paperOrientation;
  const effectivePageRange = (input.pageRange ?? jobRow.pageRange).trim() || "all";
  const effectivePagesPerSide = input.pagesPerSide ?? jobRow.pagesPerSide;

  // Enforce physical printer compatibility server-side
  if (effectiveColorMode === "color" && printerRow.capability !== "color") {
    return {
      ok: false,
      statusCode: 409,
      error: `Đơn này yêu cầu IN MÀU, không thể gửi sang máy đen trắng "${printerRow.displayName}".`,
    };
  }
  if (effectivePaperSize === "A3" && !printerRow.supportsA3) {
    return {
      ok: false,
      statusCode: 409,
      error: `Đơn này in khổ A3, máy "${printerRow.displayName}" không hỗ trợ khổ A3.`,
    };
  }
  if (
    effectiveColorMode === "bw" &&
    printerRow.capability === "color" &&
    !input.allowColorPrinterForBw
  ) {
    return {
      ok: false,
      statusCode: 409,
      error: `Đơn này là Đen trắng nhưng bạn chọn máy in màu "${printerRow.displayName}". Vui lòng xác nhận nếu vẫn muốn in trên máy màu.`,
    };
  }

  // Strict page range validation (never allow malformed ranges to silently print all pages)
  const syntaxCheck = normalizeSumatraPageRange(effectivePageRange);
  if (!syntaxCheck.valid) {
    return { ok: false, statusCode: 400, error: syntaxCheck.error };
  }
  if (jobRow.detectedPages !== null && effectivePageRange.toLowerCase() !== "all") {
    const boundsCheck = parsePageRange(effectivePageRange, jobRow.detectedPages);
    if (!boundsCheck.valid) {
      return { ok: false, statusCode: 400, error: boundsCheck.error };
    }
  }

  // Require explicit reprint confirmation if latest dispatch was completed or unknown
  const [latestExisting] = await db
    .select({
      id: printDispatches.id,
      status: printDispatches.status,
    })
    .from(printDispatches)
    .where(eq(printDispatches.jobId, jobRow.id))
    .orderBy(desc(printDispatches.createdAt))
    .limit(1);

  if (
    latestExisting &&
    (latestExisting.status === "pending" || latestExisting.status === "printing")
  ) {
    return {
      ok: false,
      statusCode: 409,
      error:
        "Tệp này đang có lệnh in chờ xử lý. Chờ máy in nhận xong hoặc hủy lệnh cũ trước khi gửi lại.",
    };
  }

  if (
    latestExisting &&
    (latestExisting.status === "completed" || latestExisting.status === "unknown") &&
    !input.confirmReprint
  ) {
    return {
      ok: false,
      statusCode: 409,
      error:
        latestExisting.status === "unknown"
          ? "Lần gửi in trước chưa rõ kết quả. Vui lòng kiểm tra máy in rồi xác nhận in lại."
          : "Tệp này đã được gửi in trước đó. Vui lòng xác nhận in lại.",
    };
  }

  const duplexEdge = resolveDuplexEdgeForJob(printerRow, {
    paperOrientation: effectiveOrientation,
    pagesPerSide: effectivePagesPerSide,
  });

  const estimatedSheets = estimateSheetsForDispatch({
    detectedPages: jobRow.detectedPages,
    pageRange: effectivePageRange,
    pagesPerSide: effectivePagesPerSide,
    sides: effectiveSides,
    copies: effectiveCopies,
  });

  let created: typeof printDispatches.$inferSelect;
  try {
    const [row] = await db
      .insert(printDispatches)
      .values({
        kind: "order",
        orderId: orderRow.id,
        jobId: jobRow.id,
        printerId: printerRow.id,
        printerName: printerRow.systemName,
        printerDisplayName: printerRow.displayName,
        status: "pending",
        copies: effectiveCopies,
        colorMode: effectiveColorMode,
        sides: effectiveSides,
        duplexEdge,
        paperSize: effectivePaperSize,
        paperOrientation: effectiveOrientation,
        pageRange: effectivePageRange,
        pagesPerSide: effectivePagesPerSide,
        estimatedSheets,
      })
      .returning();
    created = row;
  } catch (err) {
    if (isPgUniqueViolation(err, "print_dispatches_active_job_uidx")) {
      return {
        ok: false,
        statusCode: 409,
        error:
          "Tệp này vừa được gửi lệnh in từ tab khác. Vui lòng làm mới hàng đợi.",
      };
    }
    throw err;
  }

  let orderTransitionedToPrinting = false;
  let orderSnapshot:
    | {
        previousOrder: typeof orders.$inferSelect;
        updatedOrder: typeof orders.$inferSelect;
      }
    | undefined;

  if (input.startOrderPrinting && orderRow.status === "queued") {
    const [updatedOrder] = await db
      .update(orders)
      .set({ status: "printing" })
      .where(and(eq(orders.id, orderRow.id), eq(orders.status, "queued")))
      .returning();
    if (updatedOrder) {
      orderTransitionedToPrinting = true;
      orderSnapshot = { previousOrder: orderRow, updatedOrder };
    }
  }

  return {
    ok: true,
    dispatch: mapDispatchRow(created),
    orderTransitionedToPrinting,
    orderSnapshot,
  };
}

export const createTestPrintSchema = z.object({
  printerId: z.string().uuid("Mã máy in không hợp lệ."),
  sides: z.enum(["simplex", "duplex"]).optional().default("duplex"),
  paperOrientation: z.enum(["portrait", "landscape"]).optional().default("portrait"),
});

/**
 * Owner-only synthetic test sheet (1 copy A4, 2 pages with orientation arrows for duplex calibration).
 */
export async function createTestPrintDispatch(
  db: AppDatabase,
  rawInput: unknown,
): Promise<
  { ok: true; dispatch: JobDispatchSummary } | { ok: false; statusCode: 400 | 404 | 409; error: string }
> {
  const parsed = createTestPrintSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 400,
      error: parsed.error.issues[0]?.message ?? "Yêu cầu in thử không hợp lệ.",
    };
  }

  const [printerRow] = await db
    .select()
    .from(shopPrinters)
    .where(eq(shopPrinters.id, parsed.data.printerId))
    .limit(1);

  if (!printerRow) {
    return { ok: false, statusCode: 404, error: "Không tìm thấy máy in." };
  }
  if (!printerRow.isEnabled || printerRow.isHidden) {
    return {
      ok: false,
      statusCode: 409,
      error: `Máy in "${printerRow.displayName}" đang bị tắt.`,
    };
  }

  const duplexEdge = resolveDuplexEdgeForJob(printerRow, {
    paperOrientation: parsed.data.paperOrientation,
    pagesPerSide: 1,
  });

  const [created] = await db
    .insert(printDispatches)
    .values({
      kind: "test",
      orderId: null,
      jobId: null,
      printerId: printerRow.id,
      printerName: printerRow.systemName,
      printerDisplayName: printerRow.displayName,
      status: "pending",
      copies: 1,
      colorMode: printerRow.capability,
      sides: parsed.data.sides,
      duplexEdge,
      paperSize: "A4",
      paperOrientation: parsed.data.paperOrientation,
      pageRange: "all",
      pagesPerSide: 1,
      estimatedSheets: 1,
    })
    .returning();

  return { ok: true, dispatch: mapDispatchRow(created) };
}

export async function cancelPrintDispatch(
  db: AppDatabase,
  dispatchId: string,
): Promise<
  { ok: true } | { ok: false; statusCode: 400 | 404 | 409; error: string }
> {
  if (!z.string().uuid().safeParse(dispatchId).success) {
    return { ok: false, statusCode: 400, error: "Mã lệnh in không hợp lệ." };
  }

  const [cancelled] = await db
    .update(printDispatches)
    .set({
      status: "cancelled",
      completedAt: new Date(),
    })
    .where(
      and(
        eq(printDispatches.id, dispatchId),
        eq(printDispatches.status, "pending"),
      ),
    )
    .returning({ id: printDispatches.id });

  if (cancelled) {
    return { ok: true };
  }

  const [existing] = await db
    .select({ status: printDispatches.status })
    .from(printDispatches)
    .where(eq(printDispatches.id, dispatchId))
    .limit(1);

  if (!existing) {
    return { ok: false, statusCode: 404, error: "Không tìm thấy lệnh in." };
  }

  return {
    ok: false,
    statusCode: 409,
    error: "Lệnh in đã được máy in tiếp nhận hoặc đã kết thúc, không thể hủy.",
  };
}

export const claimDispatchRequestSchema = z
  .object({
    busyPrinters: z
      .array(z.string().trim().min(1).max(200))
      .max(50)
      .optional()
      .default([]),
    dryRun: z.boolean().optional().default(false),
  })
  .strict();

export type ClaimNextDispatchResult =
  | { ok: true; dispatch: ClaimedPrintDispatch | null }
  | { ok: false; statusCode: 400; error: string };

/**
 * Claims the oldest pending dispatch for an idle printer.
 * Zero DB writes on empty queue (liveness & stale recovery happen on heartbeat and counter queue load).
 * Enforces per-printer concurrency both via `busyPrinters` and the DB unique index on printing printer_name.
 */
export async function claimNextPrintDispatch(
  db: AppDatabase,
  requestUrl: string,
  rawBody: unknown = {},
): Promise<ClaimNextDispatchResult> {
  const parsed = claimDispatchRequestSchema.safeParse(rawBody ?? {});
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 400,
      error: parsed.error.issues[0]?.message ?? "Dữ liệu yêu cầu claim không hợp lệ.",
    };
  }

  const { busyPrinters, dryRun } = parsed.data;

  // Dry-run mode must NEVER claim real orders
  if (dryRun) {
    return { ok: true, dispatch: null };
  }

  // Also avoid printers already marked `printing` in DB (protects against duplicate agents)
  const currentlyPrinting = await db
    .select({ printerName: printDispatches.printerName })
    .from(printDispatches)
    .where(eq(printDispatches.status, "printing"));

  const excludedPrinters = Array.from(
    new Set([
      ...busyPrinters,
      ...currentlyPrinting.map((r) => r.printerName),
    ]),
  );

  for (let attempt = 0; attempt < 5; attempt++) {
    const whereClause =
      excludedPrinters.length > 0
        ? and(
            eq(printDispatches.status, "pending"),
            notInArray(printDispatches.printerName, excludedPrinters),
          )
        : eq(printDispatches.status, "pending");

    const [candidate] = await db
      .select()
      .from(printDispatches)
      .where(whereClause)
      .orderBy(asc(printDispatches.createdAt))
      .limit(1);

    if (!candidate) return { ok: true, dispatch: null };

    const now = new Date();
    let claimed: typeof printDispatches.$inferSelect | undefined;
    try {
      const [row] = await db
        .update(printDispatches)
        .set({
          status: "printing",
          claimedAt: now,
        })
        .where(
          and(
            eq(printDispatches.id, candidate.id),
            eq(printDispatches.status, "pending"),
          ),
        )
        .returning();
      claimed = row;
    } catch (err) {
      if (isPgUniqueViolation(err, "print_dispatches_busy_printer_uidx")) {
        excludedPrinters.push(candidate.printerName);
        continue;
      }
      throw err;
    }

    if (!claimed) {
      continue;
    }

    // Synthetic owner test sheet (generated locally by agent)
    if (claimed.kind === "test") {
      return {
        ok: true,
        dispatch: {
          id: claimed.id,
          kind: "test",
          orderId: null,
          pickupCode: "TEST",
          jobId: null,
          filename: `in-thu-${claimed.sides}.pdf`,
          downloadUrl: null,
          printerName: claimed.printerName,
          printerDisplayName: claimed.printerDisplayName,
          copies: 1,
          colorMode: claimed.colorMode,
          sides: claimed.sides,
          duplexEdge: claimed.duplexEdge,
          paperSize: claimed.paperSize,
          paperOrientation: claimed.paperOrientation,
          pageRange: "all",
          pagesPerSide: 1,
          sumatraSettings: buildSumatraPrintSettings({
            copies: 1,
            colorMode: claimed.colorMode,
            sides: claimed.sides,
            duplexEdge: claimed.duplexEdge,
            paperSize: claimed.paperSize,
            paperOrientation: claimed.paperOrientation,
            pageRange: "all",
            preImposedTwoUp: false,
          }),
          createdAt: claimed.createdAt.toISOString(),
        },
      };
    }

    if (!claimed.orderId || !claimed.jobId) {
      await db
        .update(printDispatches)
        .set({
          status: "failed",
          errorMessage: "Lệnh in thiếu thông tin đơn hàng.",
          completedAt: new Date(),
        })
        .where(eq(printDispatches.id, claimed.id));
      continue;
    }

    // Re-verify order wasn't cancelled or purged right before claim
    const [orderRow] = await db
      .select({
        pickupCode: orders.pickupCode,
        status: orders.status,
        filesPurgedAt: orders.filesPurgedAt,
      })
      .from(orders)
      .where(eq(orders.id, claimed.orderId))
      .limit(1);

    if (!orderRow || orderRow.status === "cancelled") {
      await db
        .update(printDispatches)
        .set({
          status: "cancelled",
          errorMessage: "Đơn hàng đã bị hủy trước khi in.",
          completedAt: new Date(),
        })
        .where(eq(printDispatches.id, claimed.id));
      continue;
    }

    const resolved = await resolveJobFileKey(
      db,
      claimed.orderId,
      claimed.jobId,
      "print_pdf",
    );

    if ("error" in resolved) {
      await db
        .update(printDispatches)
        .set({
          status: "failed",
          errorMessage: resolved.error,
          completedAt: new Date(),
        })
        .where(eq(printDispatches.id, claimed.id));
      continue;
    }

    let sumatraSettings: string;
    try {
      sumatraSettings = buildSumatraPrintSettings({
        copies: claimed.copies,
        colorMode: claimed.colorMode,
        sides: claimed.sides,
        duplexEdge: claimed.duplexEdge,
        paperSize: claimed.paperSize,
        paperOrientation: claimed.paperOrientation,
        pageRange: claimed.pageRange,
        preImposedTwoUp: claimed.pagesPerSide === 2,
      });
    } catch (err) {
      await db
        .update(printDispatches)
        .set({
          status: "failed",
          errorMessage:
            err instanceof Error
              ? err.message
              : "Tham số khoảng trang không hợp lệ.",
          completedAt: new Date(),
        })
        .where(eq(printDispatches.id, claimed.id));
      continue;
    }

    const { storage } = getFileStorage();
    const rawReadUrl = await storage.getReadUrl(resolved.key, 900);
    const downloadUrl = new URL(rawReadUrl, requestUrl).toString();

    return {
      ok: true,
      dispatch: {
        id: claimed.id,
        kind: "order",
        orderId: claimed.orderId,
        pickupCode: orderRow.pickupCode,
        jobId: claimed.jobId,
        filename: resolved.filename,
        downloadUrl,
        printerName: claimed.printerName,
        printerDisplayName: claimed.printerDisplayName,
        copies: claimed.copies,
        colorMode: claimed.colorMode,
        sides: claimed.sides,
        duplexEdge: claimed.duplexEdge,
        paperSize: claimed.paperSize,
        paperOrientation: claimed.paperOrientation,
        pageRange: claimed.pageRange,
        pagesPerSide: claimed.pagesPerSide,
        sumatraSettings,
        createdAt: claimed.createdAt.toISOString(),
      },
    };
  }

  return { ok: true, dispatch: null };
}

/**
 * Verifies a claimed dispatch is still actively `printing` (and its order isn't cancelled)
 * and renews `claimed_at` right before SumatraPDF launches so stale-recovery can never race
 * with slow downloads or 2-up imposition to cause duplicate prints.
 */
export async function renewPrintDispatchLease(
  db: AppDatabase,
  dispatchId: string,
): Promise<
  | { ok: true }
  | { ok: false; statusCode: 400 | 404 | 409; error: string }
> {
  if (!z.string().uuid().safeParse(dispatchId).success) {
    return { ok: false, statusCode: 400, error: "Mã lệnh in không hợp lệ." };
  }

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({
        id: printDispatches.id,
        status: printDispatches.status,
        orderId: printDispatches.orderId,
      })
      .from(printDispatches)
      .where(eq(printDispatches.id, dispatchId))
      .for("update")
      .limit(1);

    if (!existing) {
      return { ok: false, statusCode: 404, error: "Không tìm thấy lệnh in." };
    }
    if (existing.status !== "printing") {
      return {
        ok: false,
        statusCode: 409,
        error: `Lệnh in không còn ở trạng thái đang xử lý (${existing.status}).`,
      };
    }

    if (existing.orderId) {
      const [orderRow] = await tx
        .select({ status: orders.status })
        .from(orders)
        .where(eq(orders.id, existing.orderId))
        .for("update")
        .limit(1);
      if (!orderRow || orderRow.status === "cancelled") {
        await tx
          .update(printDispatches)
          .set({
            status: "cancelled",
            errorMessage: "Đơn hàng đã bị hủy trước khi đẩy sang máy in.",
            completedAt: new Date(),
          })
          .where(
            and(
              eq(printDispatches.id, dispatchId),
              eq(printDispatches.status, "printing"),
            ),
          );
        return {
          ok: false,
          statusCode: 409,
          error: "Đơn hàng đã bị hủy trước khi đẩy sang máy in.",
        };
      }
    }

    const [renewed] = await tx
      .update(printDispatches)
      .set({ claimedAt: new Date() })
      .where(
        and(
          eq(printDispatches.id, dispatchId),
          eq(printDispatches.status, "printing"),
        ),
      )
      .returning({ id: printDispatches.id });

    if (!renewed) {
      return {
        ok: false,
        statusCode: 409,
        error: "Lệnh in đã mất quyền xử lý trước khi đẩy sang máy in.",
      };
    }

    return { ok: true };
  });
}

export const completeDispatchSchema = z.object({
  status: z.enum(["completed", "failed", "unknown"]),
  errorMessage: z.string().trim().max(500).nullable().optional(),
});

/**
 * Idempotent completion endpoint so retried reports from Print Agent journal succeed cleanly.
 */
export async function completePrintDispatch(
  db: AppDatabase,
  dispatchId: string,
  rawInput: unknown,
): Promise<
  | { ok: true; idempotent?: boolean }
  | { ok: false; statusCode: 400 | 404; error: string }
> {
  if (!z.string().uuid().safeParse(dispatchId).success) {
    return { ok: false, statusCode: 400, error: "Mã lệnh in không hợp lệ." };
  }

  const parsed = completeDispatchSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      statusCode: 400,
      error:
        parsed.error.issues[0]?.message ?? "Trạng thái hoàn tất không hợp lệ.",
    };
  }

  const nextErrorMessage =
    parsed.data.status === "completed"
      ? null
      : parsed.data.errorMessage ||
        (parsed.data.status === "unknown"
          ? "Chưa rõ kết quả từ máy in. Hãy kiểm tra khay giấy trước khi in lại."
          : "Lỗi khi gửi lệnh tới máy in.");

  const [updated] = await db
    .update(printDispatches)
    .set({
      status: parsed.data.status,
      errorMessage: nextErrorMessage,
      completedAt: new Date(),
    })
    .where(
      and(
        eq(printDispatches.id, dispatchId),
        sql`${printDispatches.status} IN ('pending', 'printing', 'unknown')`,
      ),
    )
    .returning({ id: printDispatches.id });

  if (updated) {
    return { ok: true };
  }

  // Idempotent retry check: if already stored with the exact same terminal status, return OK
  const [existing] = await db
    .select({ status: printDispatches.status })
    .from(printDispatches)
    .where(eq(printDispatches.id, dispatchId))
    .limit(1);

  if (!existing) {
    return {
      ok: false,
      statusCode: 404,
      error: "Không tìm thấy lệnh in.",
    };
  }

  if (existing.status === parsed.data.status) {
    return { ok: true, idempotent: true };
  }

  return {
    ok: false,
    statusCode: 404,
    error: "Lệnh in đã kết thúc với trạng thái khác.",
  };
}

export async function getLatestDispatchesByJobIds(
  db: AppDatabase,
  jobIds: string[],
): Promise<Map<string, JobDispatchSummary>> {
  const result = new Map<string, JobDispatchSummary>();
  if (jobIds.length === 0) return result;

  const rows = await db
    .select()
    .from(printDispatches)
    .where(inArray(printDispatches.jobId, jobIds))
    .orderBy(desc(printDispatches.createdAt));

  for (const row of rows) {
    if (row.jobId && !result.has(row.jobId)) {
      result.set(row.jobId, mapDispatchRow(row));
    }
  }
  return result;
}
