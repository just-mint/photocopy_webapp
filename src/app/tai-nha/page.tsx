import { eq } from "drizzle-orm";
import { Home } from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CustomerAccountSecurityCard } from "@/components/CustomerAccountSecurityCard";
import { CustomerLogoutButton } from "@/components/CustomerLogoutButton";
import { CustomerPushPrompt } from "@/components/CustomerPushPrompt";
import { recentPreferences } from "@/server/reorder";
import { OrderUploadForm } from "@/components/OrderUploadForm";
import { PickupBoard } from "@/components/PickupBoard";
import { ShopPublicHeader } from "@/components/ShopPublicHeader";
import { getReadyDb } from "@/db";
import { pricingRules, shopSettings } from "@/db/schema";
import { ORDER_STATUS_META } from "@/domain/labels";
import { DEFAULT_PRICING_RULES, formatVnd } from "@/domain/pricing";
import {
  getCurrentCustomerAccount,
  getCustomerOrdersHistory,
} from "@/server/customer-auth";
import { isOfficeConverterConfigured } from "@/server/office-converter";
import {
  getPickupBoardData,
  getRecentAuthorizedOrders,
} from "@/server/pickup-board";

export const dynamic = "force-dynamic";

export default async function RemoteOrderPage() {
  const [{ db }, cookieStore] = await Promise.all([getReadyDb(), cookies()]);
  const account = await getCurrentCustomerAccount(db, cookieStore);

  if (!account) {
    redirect("/dang-nhap?next=/tai-nha");
  }

  const [[settings], [rulesRow], boardData, recentOwnOrders, orderHistory, preferences] =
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
      getCustomerOrdersHistory(db, account.id),
      recentPreferences(db, account.id),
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

      <main className="mx-auto max-w-6xl space-y-5 px-4 py-5 sm:px-6 sm:py-6">
        <div className="pixel-panel flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-[#241917]">
            <span className="flex h-6 w-6 items-center justify-center border-2 border-[#241917] bg-[#2B5B84] text-white">
              <Home className="h-3.5 w-3.5" />
            </span>
            <span>
              <strong>Đặt in tại nhà</strong> · Tài khoản:{" "}
              <strong>{account.displayName}</strong> (
              <span className="font-mono tabular-nums">{account.phone}</span>)
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <Link
              href="/in-truc-tiep"
              className="font-semibold text-[#63534B] underline-offset-2 hover:text-[#241917] hover:underline"
            >
              Chế độ Tại quầy
            </Link>
            <CustomerLogoutButton />
          </div>
        </div>

        <OrderUploadForm
          preferences={preferences}
          pricingRules={rules}
          depositThresholdVnd={depositThresholdVnd}
          roundingUnitVnd={roundingUnitVnd}
          orderChannel="remote"
          officeConverterEnabled={isOfficeConverterConfigured()}
          initialCustomerName={account.displayName}
          initialCustomerPhone={account.phone}
          sidebarExtras={
            <>
              <CustomerPushPrompt scope="account" />

              <div className="pixel-card p-5">
                <div className="flex items-center justify-between border-b-2 border-[#241917] pb-2.5">
                  <h2 className="text-sm font-bold text-[#241917]">
                    Đơn hàng của tôi ({orderHistory.length})
                  </h2>
                  <span className="font-mono text-[11px] text-[#63534B]">
                    Tài khoản cá nhân
                  </span>
                </div>

                {orderHistory.length === 0 ? (
                  <p className="mt-3 text-xs text-[#63534B]">
                    Bạn chưa có đơn đặt tại nhà nào. Gửi file ở khung bên trái để
                    lưu vào lịch sử tại đây.
                  </p>
                ) : (
                  <ul className="mt-3 max-h-[280px] space-y-2 overflow-y-auto pr-1">
                    {orderHistory.map((item) => {
                      const meta = ORDER_STATUS_META[item.status];
                      return (
                        <li key={item.id}>
                          <Link
                            href={`/orders/${item.id}`}
                            className="flex items-center justify-between gap-2 border-2 border-[#241917] bg-[#F6EFE2] px-3 py-2 text-xs transition-colors hover:bg-[#FFFDF8]"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-pixel font-bold text-[#C82829] tabular-nums">
                                  {item.pickupCode}
                                </span>
                                <span
                                  className={`border px-1.5 py-0.5 text-[10px] font-bold ${meta.badgeClass}`}
                                >
                                  {meta.label}
                                </span>
                              </div>
                              <p className="mt-1 font-mono text-[11px] text-[#63534B] tabular-nums">
                                {item.businessDate} · {item.jobCount} mục ·{" "}
                                {formatVnd(item.amountVnd)}
                              </p>
                            </div>
                            <span className="shrink-0 font-mono font-bold text-[#2B5B84]">
                              Xem →
                            </span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <PickupBoard
                initialData={boardData}
                recentOwnOrders={recentOwnOrders}
              />

              <CustomerAccountSecurityCard initialEmail={account.email} />

              <div className="pixel-card p-5">
                <div className="flex items-center justify-between border-b-2 border-[#241917] pb-2.5">
                  <h2 className="text-sm font-bold text-[#241917]">
                    Giá tham khảo nhanh (A4)
                  </h2>
                  <span className="font-pixel border-2 border-[#241917] bg-[#E89B81] px-1.5 py-0.5 text-[10px] font-bold text-[#241917]">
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
