import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { CustomerAuthForm } from "@/components/CustomerAuthForm";
import { ShopPublicHeader } from "@/components/ShopPublicHeader";
import { getReadyDb } from "@/db";
import { shopSettings } from "@/db/schema";
import { getCurrentCustomerAccount } from "@/server/customer-auth";

export const dynamic = "force-dynamic";

function sanitizeNextPath(raw: string | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) {
    return "/tai-nha";
  }
  return raw;
}

export default async function CustomerLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const [{ db }, cookieStore, resolvedSearch] = await Promise.all([
    getReadyDb(),
    cookies(),
    searchParams,
  ]);

  const nextPath = sanitizeNextPath(resolvedSearch.next);

  const [[settings], account] = await Promise.all([
    db
      .select({
        shopName: shopSettings.shopName,
        isOpen: shopSettings.isOpen,
        openingHoursText: shopSettings.openingHoursText,
      })
      .from(shopSettings)
      .where(eq(shopSettings.id, 1))
      .limit(1),
    getCurrentCustomerAccount(db, cookieStore),
  ]);

  if (account) {
    redirect(nextPath);
  }

  return (
    <div className="min-h-screen">
      <ShopPublicHeader
        shopName={settings?.shopName ?? "Photocopy 115"}
        isOpen={settings?.isOpen ?? true}
        openingHoursText={
          settings?.openingHoursText ?? "07:00 – 21:00 (Thứ 2 – Chủ nhật)"
        }
        rightLink={{ href: "/", label: "← Trang chọn chế độ" }}
      />

      <main className="mx-auto max-w-6xl px-gutter py-section">
        <CustomerAuthForm nextPath={nextPath} />
      </main>
    </div>
  );
}
