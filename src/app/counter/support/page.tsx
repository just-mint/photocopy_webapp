import { eq } from "drizzle-orm";
import { CounterShell } from "@/components/CounterShell";
import { CounterSupportClient } from "@/components/CounterSupportClient";
import { getReadyDb } from "@/db";
import { shopSettings } from "@/db/schema";
import {
  getCounterSupportUnreadCounts,
  listCounterBugReports,
  listCounterConversations,
} from "@/server/support";
import { getFileStorage } from "@/storage";

export const dynamic = "force-dynamic";

export default async function CounterSupportPage() {
  const { db } = await getReadyDb();
  const { storage } = getFileStorage();

  const [[settings], initialUnread, initialConversations, initialBugs] =
    await Promise.all([
      db
        .select({ shopName: shopSettings.shopName })
        .from(shopSettings)
        .where(eq(shopSettings.id, 1))
        .limit(1),
      getCounterSupportUnreadCounts(db),
      listCounterConversations(db),
      listCounterBugReports(db, storage, "all"),
    ]);

  return (
    <CounterShell
      activeTab="support"
      shopName={settings?.shopName ?? "Photocopy 115"}
    >
      <CounterSupportClient
        initialUnread={initialUnread}
        initialConversations={initialConversations}
        initialBugs={initialBugs}
      />
    </CounterShell>
  );
}
