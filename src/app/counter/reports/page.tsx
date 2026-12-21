import { eq } from "drizzle-orm";
import { ShopOverview } from "@/components/ShopOverview";
import { CounterShell } from "@/components/CounterShell";
import { OwnerReportsClient } from "@/components/OwnerReportsClient";
import { getReadyDb } from "@/db";
import { shopSettings } from "@/db/schema";
import Link from "next/link";
import { getDailyReport } from "@/server/owner";

export const dynamic = "force-dynamic";

export default async function OwnerReportsPage() {
  const { db } = await getReadyDb();
  const [[settings], initialReport] = await Promise.all([
    db
      .select({ shopName: shopSettings.shopName })
      .from(shopSettings)
      .where(eq(shopSettings.id, 1))
      .limit(1),
    getDailyReport(db),
  ]);

  return (
    <CounterShell
      activeTab="reports"
      shopName={settings?.shopName ?? "Photocopy 115"}
    >
      <ShopOverview />
      <OwnerReportsClient initialReport={initialReport} />
      <Link
        href="/counter/reports/feedback"
        className="pixel-btn-sm mt-4 inline-flex items-center bg-[#FFFCF2] px-4 py-2 text-xs font-bold text-[#291B16] hover:bg-[#FFF3D9]"
      >
        Xem đánh giá của khách →
      </Link>
    </CounterShell>
  );
}
