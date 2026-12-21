import { eq } from "drizzle-orm";
import { ArrowRight, Home, Monitor, Printer, QrCode, Store } from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { CustomerLogoutButton } from "@/components/CustomerLogoutButton";
import { PixelShopBanner } from "@/components/PixelShopBanner";
import { ShopPublicHeader } from "@/components/ShopPublicHeader";
import {
  PixelBanhChungIcon,
  PixelLanternIcon,
  PixelLixiIcon,
  PixelMaiIcon,
} from "@/components/TetPixelIcons";
import { getReadyDb } from "@/db";
import { shopSettings } from "@/db/schema";
import { formatVnd } from "@/domain/pricing";
import { getCurrentCustomerAccount } from "@/server/customer-auth";

export const dynamic = "force-dynamic";

export default async function HomePortalPage() {
  const [{ db }, cookieStore] = await Promise.all([getReadyDb(), cookies()]);
  const [[settings], account] = await Promise.all([
    db
      .select({
        shopName: shopSettings.shopName,
        isOpen: shopSettings.isOpen,
        openingHoursText: shopSettings.openingHoursText,
        depositThresholdVnd: shopSettings.depositThresholdVnd,
      })
      .from(shopSettings)
      .where(eq(shopSettings.id, 1))
      .limit(1),
    getCurrentCustomerAccount(db, cookieStore),
  ]);

  const shopName = settings?.shopName ?? "Photocopy 115";
  const isOpen = settings?.isOpen ?? true;
  const openingHours =
    settings?.openingHoursText ?? "07:00 – 21:00 (Thứ 2 – Chủ nhật)";
  const depositThresholdVnd = settings?.depositThresholdVnd ?? 50000;

  return (
    <div className="min-h-screen">
      <ShopPublicHeader
        shopName={shopName}
        isOpen={isOpen}
        openingHoursText={openingHours}
      />

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-7">
        <PixelShopBanner isOpen={isOpen} shopName={shopName} />

        {/* Two Entry Options */}
        <section aria-label="Chọn hình thức đặt in">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h1 className="flex items-center gap-2 text-base font-bold tracking-tight text-[#291B16] sm:text-lg">
              <PixelMaiIcon size={16} className="tet-mai-twinkle" />
              <span>Chọn cách đặt in của bạn</span>
            </h1>
            {account ? (
              <div className="flex items-center gap-2 text-xs">
                <span className="border-2 border-[#291B16] bg-[#FFFCF2] px-2.5 py-1 font-medium text-[#291B16]">
                  Đã đăng nhập:{" "}
                  <strong className="text-[#176347]">
                    {account.displayName}
                  </strong>
                </span>
                <CustomerLogoutButton />
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {/* Option 1: Direct at shop (no login) */}
            <article className="pixel-card tet-step-in-delay-1 group flex flex-col justify-between p-6">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center border-2 border-[#291B16] bg-[#B9231B] text-[#FFC83D] shadow-[2px_2px_0px_#291B16]">
                    <Store className="h-5 w-5" />
                  </span>
                  <span className="inline-flex items-center gap-1.5 border-2 border-[#176347] bg-[#D6EED9] px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#104632]">
                    <PixelLixiIcon size={11} className="tet-hover-hop" />
                    <span>KHÔNG CẦN ĐĂNG NHẬP</span>
                  </span>
                </div>

                <h2 className="mt-4 text-xl font-bold tracking-tight text-[#291B16]">
                  Đặt in trực tiếp
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-[#685046]">
                  Dành cho khách đang đứng tại tiệm <strong>{shopName}</strong>.
                  Gửi file ngay, xem trước cuốn 3D, vào thẳng hàng đợi in và
                  thanh toán tại quầy khi lấy đồ.
                </p>

                <ul className="mt-4 space-y-1.5 border-t-2 border-dashed border-[#291B16]/20 pt-3 text-xs text-[#291B16]">
                  <li className="flex items-center gap-2">
                    <QrCode className="h-3.5 w-3.5 shrink-0 text-[#B9231B]" />
                    <span>Gửi file tức thì không cần tạo tài khoản</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Printer className="h-3.5 w-3.5 shrink-0 text-[#176347]" />
                    <span>Vào thẳng hàng đợi, không yêu cầu đặt cọc</span>
                  </li>
                </ul>
              </div>

              <Link
                href="/in-truc-tiep"
                className="pixel-btn mt-6 inline-flex w-full items-center justify-center gap-2 bg-[#B9231B] px-5 py-3 text-sm font-bold text-[#FFFCF2] hover:bg-[#861B16]"
              >
                <span>Gửi file in trực tiếp ngay</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </article>

            {/* Option 2: Remote / At home (login required) */}
            <article className="pixel-card tet-step-in-delay-2 group flex flex-col justify-between p-6">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center border-2 border-[#291B16] bg-[#176347] text-[#FFEDAB] shadow-[2px_2px_0px_#291B16]">
                    <Home className="h-5 w-5" />
                  </span>
                  <span className="inline-flex items-center gap-1.5 border-2 border-[#291B16] bg-[#FFEDAB] px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#875500]">
                    <PixelBanhChungIcon size={11} className="tet-hover-hop" />
                    <span>{account ? "ĐÃ ĐĂNG NHẬP" : "CẦN ĐĂNG NHẬP"}</span>
                  </span>
                </div>

                <h2 className="mt-4 text-xl font-bold tracking-tight text-[#291B16]">
                  Đặt in tại nhà
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-[#685046]">
                  Gửi file đặt trước từ nhà rồi ghé tiệm lấy đúng giờ. Tự điền
                  Tên &amp; SĐT, lưu trọn lịch sử đơn và xem tiến độ từ mọi
                  thiết bị.
                </p>

                <ul className="mt-4 space-y-1.5 border-t-2 border-dashed border-[#291B16]/20 pt-3 text-xs text-[#291B16]">
                  <li className="flex items-center gap-2">
                    <span className="inline-block h-2 w-2 bg-[#176347]" />
                    <span>
                      Đăng nhập 1 lần bằng SĐT 10 số &amp; mật khẩu cá nhân
                    </span>
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="inline-block h-2 w-2 bg-[#984500]" />
                    <span>
                      Đơn từ {formatVnd(depositThresholdVnd)} trở lên cọc qua
                      VietQR trước khi in
                    </span>
                  </li>
                </ul>
              </div>

              <Link
                href={account ? "/tai-nha" : "/dang-nhap?next=/tai-nha"}
                className="pixel-btn mt-6 inline-flex w-full items-center justify-center gap-2 bg-[#176347] px-5 py-3 text-sm font-bold text-[#FFFCF2] hover:bg-[#104632]"
              >
                <span>
                  {account
                    ? "Vào đặt in tại nhà & xem đơn cũ"
                    : "Đăng nhập để đặt in tại nhà"}
                </span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </article>
          </div>
        </section>

        {/* Quick utilities strip */}
        <section className="pixel-panel tet-step-in-delay-2 flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
          <p className="flex items-center gap-2 text-[#685046]">
            <PixelLanternIcon size={14} className="tet-lantern-sway" />
            <span>
              Đã gửi đơn rồi? Kiểm tra mã lấy đồ trên{" "}
              <strong className="text-[#291B16]">
                Bảng theo dõi công khai
              </strong>
              .
            </span>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/board"
              className="pixel-btn-sm inline-flex items-center gap-1.5 bg-[#FFFCF2] px-3 py-1.5 font-semibold text-[#291B16] hover:bg-[#FFEDAB]"
            >
              <Monitor className="h-3.5 w-3.5 text-[#176347]" />
              <span>Xem Bảng nhận đơn</span>
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
