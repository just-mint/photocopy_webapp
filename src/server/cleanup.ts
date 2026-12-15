import { and, eq, inArray, isNull, lte } from "drizzle-orm";
import type { AppDatabase } from "@/db/bootstrap";
import {
  bugReports,
  orders,
  passwordResetOtps,
  printJobs,
  rateLimitBuckets,
  supportMessages,
} from "@/db/schema";
import type { FileStorage } from "@/storage";

const DEPOSIT_EXPIRY_MS = 48 * 60 * 60 * 1000;
const POST_CLOSURE_PURGE_MS = 24 * 60 * 60 * 1000;
const SUPPORT_ATTACHMENT_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;

export interface CleanupResult {
  expiredDepositOrders: number;
  purgedOrders: number;
  deletedFilesCount: number;
  purgedSupportAttachmentsCount?: number;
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

  // 3. Purge support chat & bug report image attachments older than 14 days
  const supportCutoff = new Date(
    now.getTime() - SUPPORT_ATTACHMENT_RETENTION_MS,
  );
  const [oldChatMsgs, oldBugs] = await Promise.all([
    deps.db
      .select({
        id: supportMessages.id,
        attachmentKeys: supportMessages.attachmentKeys,
      })
      .from(supportMessages)
      .where(
        and(
          lte(supportMessages.createdAt, supportCutoff),
          isNull(supportMessages.attachmentsPurgedAt),
        ),
      ),
    deps.db
      .select({
        id: bugReports.id,
        attachmentKeys: bugReports.attachmentKeys,
      })
      .from(bugReports)
      .where(
        and(
          lte(bugReports.createdAt, supportCutoff),
          isNull(bugReports.attachmentsPurgedAt),
        ),
      ),
  ]);

  const supportKeySet = new Set<string>();
  for (const row of oldChatMsgs) {
    for (const k of row.attachmentKeys) {
      if (k) supportKeySet.add(k);
    }
  }
  for (const row of oldBugs) {
    for (const k of row.attachmentKeys) {
      if (k) supportKeySet.add(k);
    }
  }

  const supportKeysToDelete = Array.from(supportKeySet);
  if (supportKeysToDelete.length > 0) {
    await deps.storage.deleteObjects(supportKeysToDelete);
  }

  await Promise.all([
    oldChatMsgs.length > 0
      ? deps.db
          .update(supportMessages)
          .set({ attachmentsPurgedAt: now })
          .where(
            inArray(
              supportMessages.id,
              oldChatMsgs.map((r) => r.id),
            ),
          )
      : Promise.resolve(),
    oldBugs.length > 0
      ? deps.db
          .update(bugReports)
          .set({ attachmentsPurgedAt: now })
          .where(
            inArray(
              bugReports.id,
              oldBugs.map((r) => r.id),
            ),
          )
      : Promise.resolve(),
  ]);

  // 4. Purge expired rate limit buckets & OTP records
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
    purgedSupportAttachmentsCount: supportKeysToDelete.length,
    ranAt: now.toISOString(),
  };
}
