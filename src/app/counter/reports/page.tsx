import { eq } from "drizzle-orm";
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
      <OwnerReportsClient initialReport={initialReport} />
      <Link href="/counter/reports/feedback" className="mt-4 inline-block border-2 p-3 font-bold">
        Xem đánh giá của khách →
      </Link>
    </CounterShell>
  );
}
