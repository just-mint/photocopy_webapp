import { and, eq, inArray, isNull, lte } from "drizzle-orm";
import type { AppDatabase } from "@/db/bootstrap";
import {
  orders,
  passwordResetOtps,
  printJobs,
  rateLimitBuckets,
} from "@/db/schema";
import type { FileStorage } from "@/storage";

const DEPOSIT_EXPIRY_MS = 48 * 60 * 60 * 1000;
const POST_CLOSURE_PURGE_MS = 24 * 60 * 60 * 1000;

export interface CleanupResult {
  expiredDepositOrders: number;
  purgedOrders: number;
  deletedFilesCount: number;
  ranAt: string;
}

/**
 * Weekend-safe cleanup:
 * 1. Auto-cancels unpaid `awaiting_deposit` orders older than 48 hours.
 * 2. Deletes R2/local files 24 hours AFTER an order reaches `picked_up` or `cancelled`,
 *    preserving unprinted weekend pre-orders until fulfilled or cancelled.
 */
export async function runCleanup(
  deps: { db: AppDatabase; storage: FileStorage },
  now: Date = new Date(),
): Promise<CleanupResult> {
  const depositCutoff = new Date(now.getTime() - DEPOSIT_EXPIRY_MS);
  const purgeCutoff = new Date(now.getTime() - POST_CLOSURE_PURGE_MS);

  // 1. Expire unpaid deposit holds > 48h old
  const staleDepositOrders = await deps.db
    .select({ id: orders.id, operatorNote: orders.operatorNote })
    .from(orders)
    .where(
      and(
        eq(orders.status, "awaiting_deposit"),
        eq(orders.depositPaid, false),
        lte(orders.createdAt, depositCutoff),
      ),
    );

  if (staleDepositOrders.length > 0) {
    for (const stale of staleDepositOrders) {
      await deps.db
        .update(orders)
        .set({
          status: "cancelled",
          closedAt: now,
          operatorNote:
            stale.operatorNote ?? "Tự động hủy do quá 48 giờ chưa đặt cọc.",
        })
        .where(eq(orders.id, stale.id));
    }
  }

  // 2. Purge files for closed orders >= 24h after closedAt
  const purgeCandidates = await deps.db
    .select({ id: orders.id })
    .from(orders)
    .where(
      and(
        inArray(orders.status, ["picked_up", "cancelled"]),
        lte(orders.closedAt, purgeCutoff),
        isNull(orders.filesPurgedAt),
      ),
    );

  let deletedFilesCount = 0;

  if (purgeCandidates.length > 0) {
    const candidateIds = purgeCandidates.map((o) => o.id);
    const jobs = await deps.db
      .select({
        r2OriginalKeys: printJobs.r2OriginalKeys,
        r2PrintPdfKey: printJobs.r2PrintPdfKey,
      })
      .from(printJobs)
      .where(inArray(printJobs.orderId, candidateIds));

    const keySet = new Set<string>();
    for (const job of jobs) {
      for (const k of job.r2OriginalKeys) {
        if (k) keySet.add(k);
      }
      if (job.r2PrintPdfKey) {
        keySet.add(job.r2PrintPdfKey);
      }
    }

    const keysToDelete = Array.from(keySet);
    if (keysToDelete.length > 0) {
      await deps.storage.deleteObjects(keysToDelete);
      deletedFilesCount = keysToDelete.length;
    }

    await deps.db
      .update(orders)
      .set({ filesPurgedAt: now })
      .where(inArray(orders.id, candidateIds));
  }

  // 3. Purge expired rate limit buckets & OTP records
  await Promise.all([
    deps.db
      .delete(rateLimitBuckets)
      .where(lte(rateLimitBuckets.expiresAt, now)),
    deps.db
      .delete(passwordResetOtps)
      .where(lte(passwordResetOtps.expiresAt, now)),
  ]);

  return {
    expiredDepositOrders: staleDepositOrders.length,
    purgedOrders: purgeCandidates.length,
    deletedFilesCount,
    ranAt: now.toISOString(),
  };
}
