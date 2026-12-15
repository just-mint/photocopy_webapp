import { eq } from "drizzle-orm";
import { ArrowRight, Home, Monitor, Printer, QrCode, Store } from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import { CustomerLogoutButton } from "@/components/CustomerLogoutButton";
import { PixelShopBanner } from "@/components/PixelShopBanner";
import { ShopPublicHeader } from "@/components/ShopPublicHeader";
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

      <main className="mx-auto max-w-6xl space-y-section px-gutter py-section">
        <PixelShopBanner isOpen={isOpen} shopName={shopName} />

        {/* Two Entry Options */}
        <section aria-label="Chọn hình thức đặt in">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-heading font-bold tracking-tight text-ink">
              Chọn cách đặt in của bạn
            </h1>
            {account ? (
              <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
                <span className="wrap-anywhere border border-line bg-surface px-2.5 py-1 font-medium text-ink">
                  Đã đăng nhập:{" "}
                  <strong className="text-accent">
                    {account.displayName}
                  </strong>
                </span>
                <CustomerLogoutButton />
              </div>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-gutter md:grid-cols-2">
            {/* Option 1: Direct at shop (no login) */}
            <article className="surface-card flex flex-col justify-between p-panel">
              <div>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center border border-line bg-selected text-ink">
                    <Store className="h-5 w-5" />
                  </span>
                  <span className="border border-success bg-success-soft px-2.5 py-0.5 font-mono text-label font-bold text-success">
                    KHÔNG CẦN ĐĂNG NHẬP
                  </span>
                </div>

                <h2 className="mt-4 text-title font-bold tracking-tight text-ink">
                  Đặt in trực tiếp
                </h2>
                <p className="mt-3 text-base leading-relaxed text-muted">
                  Dành cho khách đang đứng tại tiệm <strong>{shopName}</strong>.
                  Gửi file ngay, xem trước cuốn 3D, vào thẳng hàng đợi in và
                  thanh toán tại quầy khi lấy đồ.
                </p>

                <ul className="mt-5 space-y-2 border-t border-line pt-4 text-sm text-ink">
                  <li className="flex items-center gap-2">
                    <QrCode className="h-3.5 w-3.5 shrink-0 text-danger" />
                    <span>Gửi file tức thì không cần tạo tài khoản</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <Printer className="h-3.5 w-3.5 shrink-0 text-accent" />
                    <span>Vào thẳng hàng đợi, không yêu cầu đặt cọc</span>
                  </li>
                </ul>
              </div>

              <Link
                href="/in-truc-tiep"
                className="action mt-6 inline-flex w-full items-center justify-center gap-2 bg-ink px-5 py-3 text-sm font-bold text-inverse hover:bg-accent-hover"
              >
                <span>Gửi file in trực tiếp ngay</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </article>

            {/* Option 2: Remote / At home (login required) */}
            <article className="surface-card flex flex-col justify-between p-panel">
              <div>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center border border-line bg-accent text-inverse">
                    <Home className="h-5 w-5" />
                  </span>
                  <span className="border border-accent-hover bg-selected px-2.5 py-0.5 font-mono text-label font-bold text-accent-ink">
                    {account ? "ĐÃ ĐĂNG NHẬP" : "CẦN ĐĂNG NHẬP"}
                  </span>
                </div>

                <h2 className="mt-4 text-title font-bold tracking-tight text-ink">
                  Đặt in tại nhà
                </h2>
                <p className="mt-3 text-base leading-relaxed text-muted">
                  Gửi file đặt trước từ nhà rồi ghé tiệm lấy đúng giờ. Tự điền
                  Tên &amp; SĐT, lưu trọn lịch sử đơn và xem tiến độ từ mọi
                  thiết bị.
                </p>

                <ul className="mt-5 space-y-2 border-t border-line pt-4 text-sm text-ink">
                  <li className="flex items-center gap-2">
                    <span className="inline-block h-2 w-2 bg-accent" />
                    <span>
                      Đăng nhập 1 lần bằng SĐT 10 số &amp; mật khẩu cá nhân
                    </span>
                  </li>
                  <li className="flex items-center gap-2">
                    <span className="inline-block h-2 w-2 bg-warning" />
                    <span>
                      Đơn từ {formatVnd(depositThresholdVnd)} trở lên cọc qua
                      VietQR trước khi in
                    </span>
                  </li>
                </ul>
              </div>

              <Link
                href={account ? "/tai-nha" : "/dang-nhap?next=/tai-nha"}
                className="action mt-6 inline-flex w-full items-center justify-center gap-2 bg-accent px-5 py-3 text-sm font-bold text-inverse hover:bg-accent-hover"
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
        <section className="surface-panel flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs">
          <p className="text-muted">
            Đã gửi đơn rồi? Kiểm tra mã lấy đồ trên{" "}
            <strong className="text-ink">Bảng theo dõi công khai</strong>.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/board"
              className="action-sm inline-flex items-center gap-1.5 bg-surface px-3 py-1.5 font-semibold text-ink hover:bg-hover"
            >
              <Monitor className="h-3.5 w-3.5 text-accent" />
              <span>Xem Bảng nhận đơn</span>
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}
