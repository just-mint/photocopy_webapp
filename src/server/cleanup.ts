import { and, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import type { AppDatabase } from "@/db/bootstrap";
import {
  bugReports,
  orders,
  passwordResetOtps,
  shopSettings,
  printJobs,
  rateLimitBuckets,
  supportMessages,
  uploadBatches,
} from "@/db/schema";
import type { FileStorage } from "@/storage";

const DEPOSIT_EXPIRY_MS = 48 * 60 * 60 * 1000;
const SUPPORT_ATTACHMENT_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;

export interface CleanupResult {
  expiredDepositOrders: number;
  purgedOrders: number;
  deletedFilesCount: number;
  purgedSupportAttachmentsCount?: number;
  failedPurgeGroups?: number;
  ranAt: string;
}

/**
 * Weekend-safe cleanup:
 * 1. Auto-cancels unpaid `awaiting_deposit` orders older than 48 hours.
 * 2. Deletes R2/local files after the configured retention period once an order reaches `picked_up` or `cancelled`,
 *    preserving unprinted weekend pre-orders until fulfilled or cancelled.
 */
export async function runCleanup(
  deps: { db: AppDatabase; storage: FileStorage },
  now: Date = new Date(),
): Promise<CleanupResult> {
  const depositCutoff = new Date(now.getTime() - DEPOSIT_EXPIRY_MS);
  const [settings] = await deps.db.select({ hours: shopSettings.retentionHours })
    .from(shopSettings).where(eq(shopSettings.id, 1)).limit(1);
  const hours = settings?.hours ?? 24;
  if (hours < 1 || hours > 168) {
    throw new Error("Thời gian lưu tệp không hợp lệ (chỉ nhận 1–168 giờ).");
  }
  const purgeCutoff = new Date(now.getTime() - hours * 60 * 60 * 1000);

  // 1. Expire unpaid deposit holds > 48h old
  const staleDepositOrders = await deps.db
    .update(orders)
    .set({
      status: "cancelled",
      closedAt: now,
      operatorNote: sql`coalesce(${orders.operatorNote}, 'Tự động hủy do quá 48 giờ chưa đặt cọc.')`,
    })
    .where(and(
      eq(orders.status, "awaiting_deposit"),
      eq(orders.depositPaid, false),
      lte(orders.createdAt, depositCutoff),
    ))
    .returning({ id: orders.id });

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
  let purgedOrders = 0;
  let failedPurgeGroups = 0;

  // Use the bulk path normally. On storage failure isolate each record so
  // unrelated orders and later cleanup steps can still finish.
  async function purgeGroups(groups: Map<string, string[]>) {
    const allKeys = [...new Set([...groups.values()].flat())];
    try {
      if (allKeys.length) await deps.storage.deleteObjects(allKeys);
      return { ids: [...groups.keys()], count: allKeys.length };
    } catch {
      const ids: string[] = [];
      let count = 0;
      for (const [id, keys] of groups) {
        try {
          if (keys.length) await deps.storage.deleteObjects(keys);
          ids.push(id);
          count += keys.length;
        } catch {
          failedPurgeGroups++;
        }
      }
      return { ids, count };
    }
  }

  if (purgeCandidates.length > 0) {
    const candidateIds = purgeCandidates.map((o) => o.id);
    const jobs = await deps.db
      .select({
        orderId: printJobs.orderId,
        r2OriginalKeys: printJobs.r2OriginalKeys,
        r2PrintPdfKey: printJobs.r2PrintPdfKey,
      })
      .from(printJobs)
      .where(inArray(printJobs.orderId, candidateIds));

    const byOrder = new Map<string, string[]>(candidateIds.map((id) => [id, []]));
    for (const job of jobs) {
      const keys = byOrder.get(job.orderId)!;
      keys.push(...job.r2OriginalKeys);
      if (job.r2PrintPdfKey) keys.push(job.r2PrintPdfKey);
    }
    for (const [id, keys] of byOrder) {
      byOrder.set(id, [...new Set(keys.filter(Boolean))]);
    }
    const purged = await purgeGroups(byOrder);
    deletedFilesCount = purged.count;
    purgedOrders = purged.ids.length;
    if (purged.ids.length) {
      await deps.db.update(orders).set({ filesPurgedAt: now })
        .where(inArray(orders.id, purged.ids));
    }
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

  const chats = await purgeGroups(new Map(oldChatMsgs.map((row) => [row.id, row.attachmentKeys])));
  const bugs = await purgeGroups(new Map(oldBugs.map((row) => [row.id, row.attachmentKeys])));
  if (chats.ids.length) {
    await deps.db.update(supportMessages).set({ attachmentsPurgedAt: now })
      .where(inArray(supportMessages.id, chats.ids));
  }
  if (bugs.ids.length) {
    await deps.db.update(bugReports).set({ attachmentsPurgedAt: now })
      .where(inArray(bugReports.id, bugs.ids));
  }

  // 4. Purge expired rate limit buckets & OTP records
  await Promise.all([
    deps.db
      .delete(rateLimitBuckets)
      .where(lte(rateLimitBuckets.expiresAt, now)),
    deps.db
      .delete(passwordResetOtps)
      .where(lte(passwordResetOtps.expiresAt, now)),
  ]);

  // A claimed batch belongs to an order and follows its retention policy.
  // Lock expired unclaimed rows against any concurrent order transaction
  // before scheduling abandoned files for removal.
  await deps.db.delete(uploadBatches).where(and(
    eq(uploadBatches.claimed, true), lte(uploadBatches.expiresAt, now),
  ));
  const expired = await deps.db.update(uploadBatches)
    .set({ expiresAt: new Date(0) })
    .where(and(eq(uploadBatches.claimed, false), lte(uploadBatches.expiresAt, now)))
    .returning();
  const abandoned = await purgeGroups(new Map(
    expired.map((row) => [row.batchHash, row.storageKeys]),
  ));
  if (abandoned.ids.length) {
    await deps.db.delete(uploadBatches).where(inArray(uploadBatches.batchHash, abandoned.ids));
  }

  return {
    failedPurgeGroups,
    expiredDepositOrders: staleDepositOrders.length,
    purgedOrders,
    deletedFilesCount,
    purgedSupportAttachmentsCount: chats.count + bugs.count,
    ranAt: now.toISOString(),
  };
}
