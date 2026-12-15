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
      <header className="bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-gutter py-3">
          <div className="flex min-w-0 flex-wrap items-center gap-4">
            <Link
              href="/"
              className="flex items-center gap-2.5 text-sm font-bold tracking-tight text-ink"
            >
              <span className="flex h-8 w-8 items-center justify-center border border-line bg-selected text-ink">
                <Printer className="h-4 w-4" />
              </span>
              <span className="wordmark font-display text-lg font-bold text-ink">
                {shopName}
              </span>
            </Link>
            <nav
              className="flex flex-wrap items-center gap-1 border-b border-line py-1"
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
                        ? "bg-ink text-inverse"
                        : "text-ink hover:bg-hover"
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
              className="action-sm bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-hover"
            >
              Trang khách hàng
            </Link>
            <LogoutButton />
          </div>
        </div>
        <div className="brand-rule w-full" aria-hidden="true" />
      </header>

      <main className="mx-auto max-w-6xl px-gutter py-section">{children}</main>
    </div>
  );
}
