import { Clock } from "lucide-react";
import { cookies } from "next/headers";
import Link from "next/link";
import {
  COUNTER_COOKIE_NAME,
  getSessionSecret,
  verifySessionToken,
} from "@/auth/token-edge";

interface ShopPublicHeaderProps {
  shopName: string;
  isOpen: boolean;
  openingHoursText: string;
  rightLink?: { href: string; label: string };
}

function PixelBuildingIcon() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className="pixelated"
    >
      {/* 4-story Photocopy 115 corner building mini-glyph */}
      <rect x="2" y="1" width="12" height="2" fill="#FFFDF8" />
      <rect x="2" y="3" width="12" height="8" fill="#E2957B" />
      <rect x="4" y="4" width="3" height="2" fill="#FFFDF8" />
      <rect x="9" y="4" width="3" height="2" fill="#FFFDF8" />
      <rect x="4" y="7" width="8" height="2" fill="#FFFDF8" />
      <rect x="5" y="7.5" width="6" height="1" fill="#C82829" />
      {/* Blue-white striped awning + yellow valance */}
      <rect x="1" y="10" width="2" height="2" fill="#4E7FA6" />
      <rect x="3" y="10" width="2" height="2" fill="#E6F0F5" />
      <rect x="5" y="10" width="2" height="2" fill="#4E7FA6" />
      <rect x="7" y="10" width="2" height="2" fill="#E6F0F5" />
      <rect x="9" y="10" width="2" height="2" fill="#4E7FA6" />
      <rect x="11" y="10" width="2" height="2" fill="#E6F0F5" />
      <rect x="13" y="10" width="2" height="2" fill="#4E7FA6" />
      <rect x="1" y="12" width="14" height="1" fill="#E8C252" />
      {/* Entrance & granite pillars */}
      <rect x="2" y="13" width="3" height="3" fill="#8D8779" />
      <rect x="5" y="13" width="6" height="3" fill="#241917" />
      <rect x="11" y="13" width="3" height="3" fill="#8D8779" />
    </svg>
  );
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
      <header className="bg-[#FFFDF8]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="pixel-btn-sm flex h-10 w-10 shrink-0 items-center justify-center bg-[#E89B81]"
              aria-label={shopName}
            >
              <PixelBuildingIcon />
            </Link>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href="/"
                  className="pixel-signboard px-2.5 py-0.5 font-pixel text-sm font-bold tracking-tight text-[#C82829] sm:text-base"
                >
                  {shopName}
                </Link>
                <span
                  className={`inline-flex items-center gap-1.5 border-2 px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                    isOpen
                      ? "border-[#15803D] bg-[#DCFCE7] text-[#14532D]"
                      : "border-[#B45309] bg-[#FEF3C7] text-[#92400E]"
                  }`}
                >
                  <span
                    className={`h-2 w-2 ${
                      isOpen ? "bg-[#15803D]" : "bg-[#D97706]"
                    }`}
                  />
                  <span>{isOpen ? "Đang mở" : "Tạm nghỉ"}</span>
                </span>
              </div>
              <p className="mt-1 hidden items-center gap-1 font-mono text-[11px] text-[#63534B] sm:flex">
                <Clock className="h-3 w-3" />
                <span>Giờ mở cửa: {openingHoursText}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {rightLink ? (
              <Link
                href={rightLink.href}
                className="pixel-btn-sm bg-[#F6EFE2] px-3 py-1.5 text-xs font-semibold text-[#1E4363] hover:bg-[#DBEAFE]"
              >
                {rightLink.label}
              </Link>
            ) : (
              <Link
                href="/board"
                className="pixel-btn-sm bg-[#F6EFE2] px-3 py-1.5 text-xs font-semibold text-[#241917] hover:bg-[#EBE1CF]"
              >
                Bảng nhận
              </Link>
            )}
            {counterAuth.valid ? (
              <Link
                href="/counter"
                className="pixel-btn-sm bg-[#FFFDF8] px-3 py-1.5 text-xs font-semibold text-[#241917] hover:bg-[#F6EFE2]"
              >
                Về Quầy in
              </Link>
            ) : null}
          </div>
        </div>
        <div className="pixel-awning-strip w-full" aria-hidden="true" />
      </header>

      {!isOpen ? (
        <div className="mx-auto max-w-6xl px-4 pt-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-2 border-[#B45309] bg-[#FEF3C7] px-4 py-2 text-xs font-medium text-[#92400E] shadow-[3px_3px_0px_#241917]">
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
