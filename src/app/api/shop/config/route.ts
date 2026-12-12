import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getReadyDb } from "@/db";
import { pricingRules, shopSettings } from "@/db/schema";
import { DEFAULT_PRICING_RULES } from "@/domain/pricing";

export const dynamic = "force-dynamic";

export async function GET() {
  const { db } = await getReadyDb();
  const [[settings], [rulesRow]] = await Promise.all([
    db
      .select({
        shopName: shopSettings.shopName,
        isOpen: shopSettings.isOpen,
        openingHoursText: shopSettings.openingHoursText,
        depositThresholdVnd: shopSettings.depositThresholdVnd,
        roundingUnitVnd: shopSettings.roundingUnitVnd,
        bankBin: shopSettings.bankBin,
        bankAccountNo: shopSettings.bankAccountNo,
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

  return NextResponse.json({
    shopName: settings?.shopName ?? "Photocopy 115",
    isOpen: settings?.isOpen ?? true,
    openingHoursText:
      settings?.openingHoursText ?? "07:00 – 21:00 (Thứ 2 – Chủ nhật)",
    depositThresholdVnd: settings?.depositThresholdVnd ?? 50000,
    roundingUnitVnd: settings?.roundingUnitVnd ?? 1000,
    pricingRules: rulesRow?.rules ?? DEFAULT_PRICING_RULES,
    hasBankConfigured: Boolean(
      settings?.bankBin?.trim() && settings?.bankAccountNo?.trim(),
    ),
  });
}
