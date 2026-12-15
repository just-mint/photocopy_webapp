import { type NextRequest } from "next/server";
import { getReadyDb } from "@/db";
import { getCounterSupportUnreadCounts } from "@/server/support";
import { noStoreJson, requireCounterSession } from "@/server/support-http";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const authErr = await requireCounterSession(request);
  if (authErr) return authErr;

  const { db } = await getReadyDb();
  const unread = await getCounterSupportUnreadCounts(db);
  return noStoreJson(unread);
}
