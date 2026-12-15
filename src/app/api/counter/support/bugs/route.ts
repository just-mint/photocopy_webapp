import { type NextRequest } from "next/server";
import { getReadyDb } from "@/db";
import type { BugReportStatus } from "@/domain/types";
import { listCounterBugReports } from "@/server/support";
import { noStoreJson, requireCounterSession } from "@/server/support-http";
import { getFileStorage } from "@/storage";

export const dynamic = "force-dynamic";

const ALLOWED_FILTERS = new Set(["all", "open", "in_progress", "resolved"]);

export async function GET(request: NextRequest) {
  const authErr = await requireCounterSession(request);
  if (authErr) return authErr;

  const rawStatus = request.nextUrl.searchParams.get("status") ?? "all";
  const statusFilter = (
    ALLOWED_FILTERS.has(rawStatus) ? rawStatus : "all"
  ) as BugReportStatus | "all";

  const { db } = await getReadyDb();
  const { storage } = getFileStorage();
  const bugs = await listCounterBugReports(db, storage, statusFilter);
  return noStoreJson({ bugs });
}
