import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { OrderUploadForm } from "@/components/OrderUploadForm";
import { PickupBoard } from "@/components/PickupBoard";
import { PixelShopBanner } from "@/components/PixelShopBanner";
import { ShopPublicHeader } from "@/components/ShopPublicHeader";
import { getReadyDb } from "@/db";
import { pricingRules, shopSettings } from "@/db/schema";
import { DEFAULT_PRICING_RULES, formatVnd } from "@/domain/pricing";
import {
  getPickupBoardData,
  getRecentAuthorizedOrders,
} from "@/server/pickup-board";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const [{ db }, cookieStore] = await Promise.all([getReadyDb(), cookies()]);
  const [[settings], [rulesRow], boardData, recentOwnOrders] =
    await Promise.all([
      db
        .select({
          shopName: shopSettings.shopName,
          isOpen: shopSettings.isOpen,
          openingHoursText: shopSettings.openingHoursText,
          depositThresholdVnd: shopSettings.depositThresholdVnd,
          roundingUnitVnd: shopSettings.roundingUnitVnd,
        })
        .from(shopSettings)
        .where(eq(shopSettings.id, 1))
        .limit(1),
      db
        .select({ rules: pricingRules.rules })
        .from(pricingRules)
        .where(eq(pricingRules.id, 1))
        .limit(1),
      getPickupBoardData(db, cookieStore),
      getRecentAuthorizedOrders(db, cookieStore),
    ]);

  const shopName = settings?.shopName ?? "Photocopy 115";
  const isOpen = settings?.isOpen ?? true;
  const openingHours =
    settings?.openingHoursText ?? "07:00 – 21:00 (Thứ 2 – Chủ nhật)";
  const rules = rulesRow?.rules ?? DEFAULT_PRICING_RULES;
  const depositThresholdVnd = settings?.depositThresholdVnd ?? 50000;
  const roundingUnitVnd = settings?.roundingUnitVnd ?? 1000;

  return (
    <div className="min-h-screen">
      <ShopPublicHeader
        shopName={shopName}
        isOpen={isOpen}
        openingHoursText={openingHours}
      />

      <main className="mx-auto max-w-6xl space-y-5 px-4 py-5 sm:px-6 sm:py-6">
        <PixelShopBanner isOpen={isOpen} shopName={shopName} />

        <OrderUploadForm
          pricingRules={rules}
          depositThresholdVnd={depositThresholdVnd}
          roundingUnitVnd={roundingUnitVnd}
          sidebarExtras={
            <>
              <PickupBoard
                initialData={boardData}
                recentOwnOrders={recentOwnOrders}
              />

              <div className="pixel-card p-5">
                <div className="flex items-center justify-between border-b-2 border-[#241917] pb-2.5">
                  <h2 className="text-sm font-bold text-[#241917]">
                    Giá tham khảo nhanh (A4)
                  </h2>
                  <span className="font-pixel bg-[#E89B81] border-2 border-[#241917] px-1.5 py-0.5 text-[10px] font-bold text-[#241917]">
                    VND
                  </span>
                </div>
                <dl className="mt-3 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-[#63534B]">Đen trắng 1 mặt</dt>
                    <dd className="font-mono font-bold text-[#241917] tabular-nums">
                      {formatVnd(rules.paperRates.A4.bw[0].simplexRateVnd)}/tờ
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#63534B]">Đen trắng 2 mặt</dt>
                    <dd className="font-mono font-bold text-[#241917] tabular-nums">
                      {formatVnd(rules.paperRates.A4.bw[0].duplexRateVnd)}/tờ
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#63534B]">Đóng lò xo</dt>
                    <dd className="font-mono font-bold text-[#241917] tabular-nums">
                      +{formatVnd(rules.finishingFeesVnd.spiral_bind)}/cuốn
                    </dd>
                  </div>
                  <div className="flex justify-between border-t-2 border-dashed border-[#241917]/30 pt-2">
                    <dt className="text-[#63534B]">Đơn cọc trước từ</dt>
                    <dd className="font-mono font-bold text-[#2B5B84] tabular-nums">
                      {formatVnd(depositThresholdVnd)}
                    </dd>
                  </div>
                </dl>
              </div>
            </>
          }
        />
      </main>
    </div>
  );
}
