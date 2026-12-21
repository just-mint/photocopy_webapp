import { eq } from "drizzle-orm";
import { Store } from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { OrderUploadForm } from "@/components/OrderUploadForm";
import { PickupBoard } from "@/components/PickupBoard";
import { ShopPublicHeader } from "@/components/ShopPublicHeader";
import { getReadyDb } from "@/db";
import { pricingRules, shopSettings } from "@/db/schema";
import { DEFAULT_PRICING_RULES, formatVnd } from "@/domain/pricing";
import { getCurrentCustomerAccount } from "@/server/customer-auth";
import { isOfficeConverterConfigured } from "@/server/office-converter";
import {
  getPickupBoardData,
  getRecentAuthorizedOrders,
} from "@/server/pickup-board";

export const dynamic = "force-dynamic";

export default async function DirectPrintPage() {
  const [{ db }, cookieStore] = await Promise.all([getReadyDb(), cookies()]);
  const [[settings], [rulesRow], boardData, recentOwnOrders, account] =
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
      getCurrentCustomerAccount(db, cookieStore),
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
        rightLink={{ href: "/", label: "← Chọn chế độ" }}
      />

      <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6 sm:py-7">
        <div className="pixel-panel flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2 font-semibold text-[#291B16]">
            <span className="flex h-6 w-6 items-center justify-center border-2 border-[#291B16] bg-[#B9231B] text-[#FFC83D]">
              <Store className="h-3.5 w-3.5" />
            </span>
            <span>
              Chế độ <strong>Đặt in trực tiếp</strong> · Không cần đăng nhập ·
              Vào thẳng hàng đợi in ngay tại quầy
            </span>
          </div>
          <Link
            href="/tai-nha"
            className="font-semibold text-[#176347] underline-offset-2 hover:underline"
          >
            Đặt từ xa tại nhà? →
          </Link>
        </div>

        <OrderUploadForm
          pricingRules={rules}
          depositThresholdVnd={depositThresholdVnd}
          roundingUnitVnd={roundingUnitVnd}
          orderChannel="direct"
          officeConverterEnabled={isOfficeConverterConfigured()}
          initialCustomerName={account?.displayName ?? ""}
          initialCustomerPhone={account?.phone ?? ""}
          sidebarExtras={
            <>
              <PickupBoard
                initialData={boardData}
                recentOwnOrders={recentOwnOrders}
              />

              <div className="pixel-card p-5">
                <div className="flex items-center justify-between border-b-2 border-[#291B16] pb-2.5">
                  <h2 className="text-sm font-bold text-[#291B16]">
                    Giá tham khảo nhanh (A4)
                  </h2>
                  <span className="font-pixel border-2 border-[#291B16] bg-[#FFC83D] px-1.5 py-0.5 text-[10px] font-bold text-[#291B16]">
                    VND
                  </span>
                </div>
                <dl className="mt-3 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-[#685046]">Đen trắng 1 mặt</dt>
                    <dd className="font-mono font-bold text-[#291B16] tabular-nums">
                      {formatVnd(rules.paperRates.A4.bw[0].simplexRateVnd)}/tờ
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#685046]">Đen trắng 2 mặt</dt>
                    <dd className="font-mono font-bold text-[#291B16] tabular-nums">
                      {formatVnd(rules.paperRates.A4.bw[0].duplexRateVnd)}/tờ
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#685046]">Đóng lò xo</dt>
                    <dd className="font-mono font-bold text-[#291B16] tabular-nums">
                      +{formatVnd(rules.finishingFeesVnd.spiral_bind)}/cuốn
                    </dd>
                  </div>
                  <div className="flex justify-between border-t-2 border-dashed border-[#291B16]/30 pt-2">
                    <dt className="text-[#685046]">Thanh toán</dt>
                    <dd className="font-mono font-bold text-[#176347]">
                      Tại quầy khi lấy đơn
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
