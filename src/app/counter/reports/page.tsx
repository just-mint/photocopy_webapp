import { eq } from "drizzle-orm";
import { ShopOverview } from "@/components/ShopOverview";
import { CounterShell } from "@/components/CounterShell";
import { OwnerReportsClient } from "@/components/OwnerReportsClient";
import { getReadyDb } from "@/db";
import { shopSettings } from "@/db/schema";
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
    </CounterShell>
  );
}
