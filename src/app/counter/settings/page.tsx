import { CounterShell } from "@/components/CounterShell";
import { OwnerSettingsClient } from "@/components/OwnerSettingsClient";
import { getReadyDb } from "@/db";
import { getOwnerSettings } from "@/server/owner";

export const dynamic = "force-dynamic";

export default async function OwnerSettingsPage() {
  const { db } = await getReadyDb();
  const settings = await getOwnerSettings(db);

  return (
    <CounterShell activeTab="settings" shopName={settings.shopName}>
      <OwnerSettingsClient initialSettings={settings} />
    </CounterShell>
  );
}
