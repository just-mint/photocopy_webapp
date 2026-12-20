import { and, desc, eq, gte, isNull, lt, or } from "drizzle-orm";
import { z } from "zod";
import { hashPin } from "@/auth/pin";
import type { AppDatabase } from "@/db/bootstrap";
import { orders, pricingRules, shopSettings } from "@/db/schema";
import { getBusinessDateVietnam, vietnamDayBounds } from "@/domain/pickup-code";
import {
  DEFAULT_PRICING_RULES,
  pricingRulesSchema,
  type PricingRulesConfig,
} from "@/domain/pricing";
import type { OrderStatus, PaymentMethod } from "@/domain/types";

const pinOptionalSchema = z
  .string()
  .trim()
  .optional()
  .refine(
    (val) => !val || /^\d{4,12}$/.test(val),
    "Mã PIN mới phải gồm 4–12 chữ số.",
  );

export const updateOwnerSettingsSchema = z.object({
  retentionHours: z
    .number({
      invalid_type_error: "Thời gian lưu tệp phải là số nguyên từ 1 đến 168 giờ.",
    })
    .int("Thời gian lưu tệp phải là số nguyên giờ.")
    .min(1, "Thời gian lưu tệp tối thiểu 1 giờ.")
    .max(168, "Thời gian lưu tệp tối đa 168 giờ (7 ngày).")
    .optional(),
  shopName: z.string().trim().min(1).max(80),
  openingHoursText: z.string().trim().min(1).max(120),
  depositThresholdVnd: z.number().int().min(0).max(100_000_000),
  roundingUnitVnd: z.union([z.literal(1), z.literal(500), z.literal(1000)]),
  bankBin: z.string().trim().max(20),
  bankAccountNo: z.string().trim().max(40),
  bankAccountName: z.string().trim().max(80),
  pricingRules: pricingRulesSchema,
  newCounterPin: pinOptionalSchema,
  newOwnerPin: pinOptionalSchema,
});

export type UpdateOwnerSettingsInput = z.infer<
  typeof updateOwnerSettingsSchema
>;

export interface OwnerSettingsData {
  retentionHours: number;
  shopName: string;
  isOpen: boolean;
  openingHoursText: string;
  depositThresholdVnd: number;
  roundingUnitVnd: number;
  bankBin: string;
  bankAccountNo: string;
  bankAccountName: string;
  pricingRules: PricingRulesConfig;
}

function normalizePricingRules(rules: PricingRulesConfig): PricingRulesConfig {
  const sortTiers = <T extends { minSheets: number }>(tiers: T[]) =>
    [...tiers].sort((a, b) => a.minSheets - b.minSheets);

  return {
    ...rules,
    paperRates: {
      A4: {
        bw: sortTiers(rules.paperRates.A4.bw),
        color: sortTiers(rules.paperRates.A4.color),
      },
      A3: {
        bw: sortTiers(rules.paperRates.A3.bw),
        color: sortTiers(rules.paperRates.A3.color),
      },
      A5: {
        bw: sortTiers(rules.paperRates.A5.bw),
        color: sortTiers(rules.paperRates.A5.color),
      },
    },
  };
}

export async function getOwnerSettings(
  db: AppDatabase,
): Promise<OwnerSettingsData> {
  const [[settings], [rulesRow]] = await Promise.all([
    db
      .select({
        retentionHours: shopSettings.retentionHours,
        shopName: shopSettings.shopName,
        isOpen: shopSettings.isOpen,
        openingHoursText: shopSettings.openingHoursText,
        depositThresholdVnd: shopSettings.depositThresholdVnd,
        roundingUnitVnd: shopSettings.roundingUnitVnd,
        bankBin: shopSettings.bankBin,
        bankAccountNo: shopSettings.bankAccountNo,
        bankAccountName: shopSettings.bankAccountName,
      })
      .from(shopSettings)
      .where(eq(shopSettings.id, 1))
      .limit(1),
    db
      .select({ rules: pricingRules.rules })
      .from(pricingRules)
      .where(eq(pricingRules.id, 1))
      .limit(1),
  ]);

  return {
    retentionHours: settings?.retentionHours ?? 24,
    shopName: settings?.shopName ?? "Photocopy 115",
    isOpen: settings?.isOpen ?? true,
    openingHoursText:
      settings?.openingHoursText ?? "07:00 – 21:00 (Thứ 2 – Chủ nhật)",
    depositThresholdVnd: settings?.depositThresholdVnd ?? 50000,
    roundingUnitVnd: settings?.roundingUnitVnd ?? 1000,
    bankBin: settings?.bankBin ?? "",
    bankAccountNo: settings?.bankAccountNo ?? "",
    bankAccountName: settings?.bankAccountName ?? "",
    pricingRules: rulesRow?.rules ?? DEFAULT_PRICING_RULES,
  };
}

export async function updateOwnerSettings(
  db: AppDatabase,
  rawInput: unknown,
): Promise<OwnerSettingsData> {
  const input = updateOwnerSettingsSchema.parse(rawInput);
  const normalizedRules = normalizePricingRules(input.pricingRules);

  await db.transaction(async (tx) => {
    const settingsPatch: Partial<typeof shopSettings.$inferInsert> = {
      retentionHours: input.retentionHours,
      shopName: input.shopName,
      openingHoursText: input.openingHoursText,
      depositThresholdVnd: input.depositThresholdVnd,
      roundingUnitVnd: input.roundingUnitVnd,
      bankBin: input.bankBin,
      bankAccountNo: input.bankAccountNo,
      bankAccountName: input.bankAccountName,
      updatedAt: new Date(),
    };

    if (input.newCounterPin) {
      settingsPatch.counterPinHash = hashPin(input.newCounterPin);
    }
    if (input.newOwnerPin) {
      settingsPatch.ownerPinHash = hashPin(input.newOwnerPin);
    }

    await tx
      .update(shopSettings)
      .set(settingsPatch)
      .where(eq(shopSettings.id, 1));

    await tx
      .update(pricingRules)
      .set({ rules: normalizedRules, updatedAt: new Date() })
      .where(eq(pricingRules.id, 1));
  });

  return getOwnerSettings(db);
}

export interface DailyReportOrderItem {
  id: string;
  pickupCode: string;
  customerName: string;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  amountVnd: number;
  depositAmountVnd?: number | null;
  createdAt: string;
  closedAt: string | null;
}

export interface DailyReportData {
  businessDate: string;
  totalOrders: number;
  completedCount: number;
  cancelledCount: number;
  activeCount: number;
  cashTotalVnd: number;
  vietqrTotalVnd: number;
  grandTotalVnd: number;
  orders: DailyReportOrderItem[];
}

export async function getDailyReport(
  db: AppDatabase,
  businessDateIso: string = getBusinessDateVietnam(),
): Promise<DailyReportData> {
  const { start, end } = vietnamDayBounds(businessDateIso);
  const rows = await db
    .select({
      id: orders.id,
      pickupCode: orders.pickupCode,
      customerName: orders.customerName,
      status: orders.status,
      paymentMethod: orders.paymentMethod,
      depositAmountVnd: orders.depositAmountVnd,
      estimatedPriceVnd: orders.estimatedPriceVnd,
      finalPriceVnd: orders.finalPriceVnd,
      createdAt: orders.createdAt,
      closedAt: orders.closedAt,
    })
    .from(orders)
    .where(or(
      and(gte(orders.closedAt, start), lt(orders.closedAt, end)),
      and(isNull(orders.closedAt), eq(orders.businessDate, businessDateIso)),
    ))
    .orderBy(desc(orders.createdAt));

  let completedCount = 0;
  let cancelledCount = 0;
  let activeCount = 0;
  let cashTotalVnd = 0;
  let vietqrTotalVnd = 0;

  const items: DailyReportOrderItem[] = rows.map((row) => {
    const amountVnd = row.finalPriceVnd ?? row.estimatedPriceVnd;
    if (row.status === "picked_up") {
      completedCount++;
      if (row.paymentMethod === "cash") {
        // A cash pickup can include an earlier VietQR transfer.
        const transfer = Math.min(amountVnd, row.depositAmountVnd ?? 0);
        vietqrTotalVnd += transfer;
        cashTotalVnd += amountVnd - transfer;
      } else if (row.paymentMethod === "vietqr") {
        vietqrTotalVnd += amountVnd;
      }
    } else if (row.status === "cancelled") {
      cancelledCount++;
    } else {
      activeCount++;
    }

    return {
      id: row.id,
      pickupCode: row.pickupCode,
      customerName: row.customerName,
      status: row.status,
      paymentMethod: row.paymentMethod,
      depositAmountVnd: row.depositAmountVnd,
      amountVnd,
      createdAt: row.createdAt.toISOString(),
      closedAt: row.closedAt ? row.closedAt.toISOString() : null,
    };
  });

  return {
    businessDate: businessDateIso,
    totalOrders: rows.length,
    completedCount,
    cancelledCount,
    activeCount,
    cashTotalVnd,
    vietqrTotalVnd,
    grandTotalVnd: cashTotalVnd + vietqrTotalVnd,
    orders: items,
  };
}
