import { Clock } from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import {
  COUNTER_COOKIE_NAME,
  getSessionSecret,
  verifySessionToken,
} from "@/auth/token-edge";
import { PixelBuildingIcon, PixelMaiIcon } from "./TetPixelIcons";

interface ShopPublicHeaderProps {
  shopName: string;
  isOpen: boolean;
  openingHoursText: string;
  rightLink?: { href: string; label: string };
}

export async function ShopPublicHeader({
  shopName,
  isOpen,
  openingHoursText,
  rightLink,
}: ShopPublicHeaderProps) {
  const cookieStore = await cookies();
  const counterAuth = await verifySessionToken(
    cookieStore.get(COUNTER_COOKIE_NAME)?.value,
    "counter",
    getSessionSecret(),
  );

  return (
    <>
      <header className="bg-[#FFFCF2]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="pixel-btn-sm flex h-10 w-10 shrink-0 items-center justify-center bg-[#B9231B]"
              aria-label={shopName}
            >
              <PixelBuildingIcon />
            </Link>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href="/"
                  className="pixel-signboard px-2.5 py-0.5 font-pixel text-sm font-bold tracking-tight sm:text-base"
                >
                  {shopName}
                </Link>
                <span
                  className={`inline-flex items-center gap-1.5 border-2 px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                    isOpen
                      ? "border-[#176347] bg-[#D6EED9] text-[#104632]"
                      : "border-[#984500] bg-[#FFEDAB] text-[#875500]"
                  }`}
                >
                  <span
                    className={`h-2 w-2 ${
                      isOpen ? "bg-[#176347]" : "bg-[#984500]"
                    }`}
                  />
                  <span>{isOpen ? "Đang mở" : "Tạm nghỉ"}</span>
                </span>
                <span className="hidden items-center gap-1 border-2 border-[#291B16] bg-[#FFC83D] px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider text-[#291B16] md:inline-flex">
                  <PixelMaiIcon size={10} className="tet-mai-twinkle" />
                  <span>TẾT 2027</span>
                </span>
              </div>
              <p className="mt-1 hidden items-center gap-1 font-mono text-[11px] text-[#685046] sm:flex">
                <Clock className="h-3 w-3" />
                <span>Giờ mở cửa: {openingHoursText}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {rightLink ? (
              <Link
                href={rightLink.href}
                className="pixel-btn-sm bg-[#FFF3D9] px-3 py-1.5 text-xs font-semibold text-[#104632] hover:bg-[#D6EED9]"
              >
                {rightLink.label}
              </Link>
            ) : (
              <Link
                href="/board"
                className="pixel-btn-sm bg-[#FFF3D9] px-3 py-1.5 text-xs font-semibold text-[#291B16] hover:bg-[#FFEDAB]"
              >
                Bảng nhận
              </Link>
            )}
            {counterAuth.valid ? (
              <Link
                href="/counter"
                className="pixel-btn-sm bg-[#FFFCF2] px-3 py-1.5 text-xs font-semibold text-[#291B16] hover:bg-[#F2E3C5]"
              >
                Về Quầy in
              </Link>
            ) : null}
          </div>
        </div>
        <div className="pixel-awning-strip w-full" aria-hidden="true" />
      </header>

      {!isOpen ? (
        <div className="mx-auto max-w-6xl px-4 pt-5 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-[#984500] bg-[#FFEDAB] px-4 py-2 text-xs font-medium text-[#875500] shadow-[3px_3px_0px_#291B16]">
            <span>
              Quán đang tạm nghỉ — Bạn vẫn có thể gửi file trước cho ca mở cửa
              tiếp theo.
            </span>
            <span className="font-mono text-[11px]">{openingHoursText}</span>
          </div>
        </div>
      ) : null}
    </>
  );
}
