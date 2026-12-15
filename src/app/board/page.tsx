import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { PickupBoard } from "@/components/PickupBoard";
import { ShopPublicHeader } from "@/components/ShopPublicHeader";
import { getReadyDb } from "@/db";
import { shopSettings } from "@/db/schema";
import { getPickupBoardData } from "@/server/pickup-board";

export const dynamic = "force-dynamic";

export default async function PublicBoardPage() {
  const [{ db }, cookieStore] = await Promise.all([getReadyDb(), cookies()]);
  const [[settings], boardData] = await Promise.all([
    db
      .select({
        shopName: shopSettings.shopName,
        isOpen: shopSettings.isOpen,
        openingHoursText: shopSettings.openingHoursText,
      })
      .from(shopSettings)
      .where(eq(shopSettings.id, 1))
      .limit(1),
    getPickupBoardData(db, cookieStore),
  ]);

  return (
    <div className="min-h-screen">
      <ShopPublicHeader
        shopName={settings?.shopName ?? "Photocopy 115"}
        isOpen={settings?.isOpen ?? true}
        openingHoursText={
          settings?.openingHoursText ?? "07:00 – 21:00 (Thứ 2 – Chủ nhật)"
        }
        rightLink={{ href: "/", label: "← Gửi file in mới" }}
      />

      <main className="mx-auto max-w-6xl px-gutter py-section">
        <PickupBoard initialData={boardData} displayMode="fullscreen" />
      </main>
    </div>
  );
}
