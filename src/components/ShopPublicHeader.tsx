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
    >
      {/* 4-story Photocopy 115 corner building mini-glyph */}
      <rect x="2" y="1" width="12" height="2" fill="var(--px-sheet)" />
      <rect x="2" y="3" width="12" height="8" fill="var(--px-ink)" />
      <rect x="4" y="4" width="3" height="2" fill="var(--px-sheet)" />
      <rect x="9" y="4" width="3" height="2" fill="var(--px-sheet)" />
      <rect x="4" y="7" width="8" height="2" fill="var(--px-sheet)" />
      <rect x="5" y="7.5" width="6" height="1" fill="var(--px-cobalt)" />
      {/* Striped awning */}
      <rect x="1" y="10" width="2" height="2" fill="var(--px-cobalt)" />
      <rect x="3" y="10" width="2" height="2" fill="var(--px-sheet)" />
      <rect x="5" y="10" width="2" height="2" fill="var(--px-cobalt)" />
      <rect x="7" y="10" width="2" height="2" fill="var(--px-sheet)" />
      <rect x="9" y="10" width="2" height="2" fill="var(--px-cobalt)" />
      <rect x="11" y="10" width="2" height="2" fill="var(--px-sheet)" />
      <rect x="13" y="10" width="2" height="2" fill="var(--px-cobalt)" />
      <rect x="1" y="12" width="14" height="1" fill="var(--px-ink)" />
      {/* Entrance & granite pillars */}
      <rect x="2" y="13" width="3" height="3" fill="var(--px-control)" />
      <rect x="5" y="13" width="6" height="3" fill="var(--px-ink)" />
      <rect x="11" y="13" width="3" height="3" fill="var(--px-control)" />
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
      <header className="bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-gutter py-3">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/"
              className="action-sm flex h-10 w-10 shrink-0 items-center justify-center bg-selected"
              aria-label={shopName}
            >
              <PixelBuildingIcon />
            </Link>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  href="/"
                  className="wordmark text-lg font-bold text-ink sm:text-xl"
                >
                  {shopName}
                </Link>
                <span
                  className={`inline-flex items-center gap-1.5 border px-2 py-0.5 font-mono text-label font-bold uppercase ${
                    isOpen
                      ? "border-success bg-success-soft text-success"
                      : "border-warning bg-warning-soft text-warning"
                  }`}
                >
                  <span
                    className={`h-2 w-2 ${
                      isOpen ? "bg-success" : "bg-warning"
                    }`}
                  />
                  <span>{isOpen ? "Đang mở" : "Tạm nghỉ"}</span>
                </span>
              </div>
              <p className="mt-1 hidden items-center gap-1 font-mono text-label text-muted sm:flex">
                <Clock className="h-3 w-3" />
                <span>Giờ mở cửa: {openingHoursText}</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {rightLink ? (
              <Link
                href={rightLink.href}
                className="action-sm bg-paper px-3 py-1.5 text-xs font-semibold text-accent-ink hover:bg-accent-soft"
              >
                {rightLink.label}
              </Link>
            ) : (
              <Link
                href="/board"
                className="action-sm bg-paper px-3 py-1.5 text-xs font-semibold text-ink hover:bg-hover"
              >
                Bảng nhận
              </Link>
            )}
            {counterAuth.valid ? (
              <Link
                href="/counter"
                className="action-sm bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-hover"
              >
                Về Quầy in
              </Link>
            ) : null}
          </div>
        </div>
        <div className="brand-rule w-full" aria-hidden="true" />
      </header>

      {!isOpen ? (
        <div className="mx-auto max-w-6xl px-gutter pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border border-warning bg-warning-soft px-4 py-2 text-xs font-medium text-warning">
            <span>
              Quán đang tạm nghỉ — Bạn vẫn có thể gửi file trước cho ca mở cửa
              tiếp theo.
            </span>
            <span className="font-mono text-label">{openingHoursText}</span>
          </div>
        </div>
      ) : null}
    </>
  );
}
