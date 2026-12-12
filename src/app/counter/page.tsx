import { CounterQueueClient } from "@/components/CounterQueueClient";
import { CounterShell } from "@/components/CounterShell";
import { getReadyDb } from "@/db";
import { getCounterQueue } from "@/server/counter";

export const dynamic = "force-dynamic";

export default async function CounterQueuePage() {
  const { db } = await getReadyDb();
  const initialQueue = await getCounterQueue(db);

  return (
    <CounterShell activeTab="queue" shopName={initialQueue.shopName}>
      <CounterQueueClient initialData={initialQueue} />
    </CounterShell>
  );
}
