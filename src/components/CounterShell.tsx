import { Printer } from "lucide-react";
import Link from "next/link";
import { CounterSupportNavBadge } from "./CounterSupportNavBadge";
import { LogoutButton } from "./LogoutButton";

interface CounterShellProps {
  activeTab: "queue" | "support" | "settings" | "reports";
  shopName: string;
  children: React.ReactNode;
}

const NAV_ITEMS = [
  { id: "queue" as const, href: "/counter", label: "Hàng đợi in" },
  {
    id: "support" as const,
    href: "/counter/support",
    label: "Hỗ trợ & Báo lỗi",
  },
  {
    id: "settings" as const,
    href: "/counter/settings",
    label: "Bảng giá & VietQR",
  },
  { id: "reports" as const, href: "/counter/reports", label: "Tổng kết ngày" },
];

export function CounterShell({
  activeTab,
  shopName,
  children,
}: CounterShellProps) {
  return (
    <div className="min-h-screen">
      <header className="bg-[#FFFDF8]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center gap-4">
            <Link
              href="/"
              className="flex items-center gap-2.5 text-sm font-bold tracking-tight text-[#241917]"
            >
              <span className="flex h-8 w-8 items-center justify-center border-2 border-[#241917] bg-[#E89B81] text-[#241917] shadow-[2px_2px_0px_#241917]">
                <Printer className="h-4 w-4" />
              </span>
              <span className="pixel-signboard px-2 py-0.5 font-pixel text-sm font-bold text-[#C82829]">
                {shopName}
              </span>
            </Link>
            <nav
              className="flex items-center gap-1 border-2 border-[#241917] bg-[#EBE1CF] p-0.5"
              aria-label="Điều hướng quầy"
            >
              {NAV_ITEMS.map((item) => {
                const active = item.id === activeTab;
                return (
                  <Link
                    key={item.id}
                    href={item.href}
                    className={`inline-flex select-none items-center px-3 py-1.5 text-xs font-bold transition-colors sm:text-sm ${
                      active
                        ? "bg-[#2B5B84] text-white"
                        : "text-[#241917] hover:bg-[#F6EFE2]"
                    }`}
                  >
                    <span>{item.label}</span>
                    {item.id === "support" ? <CounterSupportNavBadge /> : null}
                  </Link>
                );
              })}
            </nav>
          </div>
          <div className="flex items-center gap-2.5">
            <Link
              href="/"
              className="pixel-btn-sm bg-[#FFFDF8] px-3 py-1.5 text-xs font-semibold text-[#241917] hover:bg-[#F6EFE2]"
            >
              Trang khách hàng
            </Link>
            <LogoutButton />
          </div>
        </div>
        <div className="pixel-awning-strip w-full" aria-hidden="true" />
      </header>

      <main className="mx-auto max-w-6xl px-4 py-7 sm:px-6">{children}</main>
    </div>
  );
}
