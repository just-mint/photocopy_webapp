import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createInMemoryTestDb } from "@/db";
import {
  bugReports,
  customerAccounts,
  orders,
  printJobs,
  shopSettings,
  supportConversations,
  supportMessages,
} from "@/db/schema";
import type { OrderStatus } from "@/domain/types";
import { runCleanup } from "@/server/cleanup";
import { LocalFileStorage } from "@/storage";

describe("Weekend-safe cleanup (48h deposit expiry + 24h post-closure purge)", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })),
    );
    tempDirs.length = 0;
  });

  it("preserves unprinted weekend orders and recent closures while purging >=24h closed files", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "photocopy-cleanup-"));
    tempDirs.push(dir);
    const storage = new LocalFileStorage(dir);
    const { db, client } = await createInMemoryTestDb();

    const now = new Date("2026-12-07T08:00:00Z"); // Monday morning
    const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600 * 1000);

    try {
      async function seedOrder(opts: {
        code: string;
        status: OrderStatus;
        createdAt: Date;
        closedAt: Date | null;
      }) {
        const origKey = `uploads/${opts.code}.pdf`;
        const bundledKey = `bundled/${opts.code}-bundle.pdf`;
        await storage.putObject(origKey, new TextEncoder().encode("orig"), "application/pdf");
        await storage.putObject(bundledKey, new TextEncoder().encode("bundle"), "application/pdf");

        const [orderRow] = await db
          .insert(orders)
          .values({
            pickupCode: opts.code,
            businessDate: "2026-12-05",
            customerName: "Minh",
            customerPhone: "0901234567",
            phoneLast4: "4567",
            accessTokenHash: `hash-${opts.code}`,
            status: opts.status,
            isPriceEstimate: false,
            estimatedPriceVnd: 60000,
            depositPaid: false,
            createdAt: opts.createdAt,
            closedAt: opts.closedAt,
          })
          .returning();

        await db.insert(printJobs).values({
          orderId: orderRow.id,
          sortOrder: 0,
          jobKind: "pdf",
          originalFilenames: [`${opts.code}.pdf`],
          r2OriginalKeys: [origKey],
          r2PrintPdfKey: bundledKey,
          totalSizeBytes: 100,
          detectedPages: 5,
          copies: 1,
          jobPriceVnd: 60000,
        });

        return { id: orderRow.id, origKey, bundledKey };
      }

      // 1. Weekend queued order (72h old) -> MUST keep files & status
      const o1 = await seedOrder({
        code: "#A01",
        status: "queued",
        createdAt: hoursAgo(72),
        closedAt: null,
      });
      // 2. Printed ready order (72h old) -> MUST keep files & status
      const o2 = await seedOrder({
        code: "#A02",
        status: "ready",
        createdAt: hoursAgo(72),
        closedAt: null,
      });
      // 3. Unpaid deposit hold (49h old) -> auto-cancel now, keep files for next 24h
      const o3 = await seedOrder({
        code: "#A03",
        status: "awaiting_deposit",
        createdAt: hoursAgo(49),
        closedAt: null,
      });
      // 4. Picked up 12h ago -> MUST keep files
      const o4 = await seedOrder({
        code: "#A04",
        status: "picked_up",
        createdAt: hoursAgo(30),
        closedAt: hoursAgo(12),
      });
      // 5. Picked up 25h ago -> PURGE files
      const o5 = await seedOrder({
        code: "#A05",
        status: "picked_up",
        createdAt: hoursAgo(48),
        closedAt: hoursAgo(25),
      });
      // 6. Cancelled 25h ago -> PURGE files
      const o6 = await seedOrder({
        code: "#A06",
        status: "cancelled",
        createdAt: hoursAgo(48),
        closedAt: hoursAgo(25),
      });

      const paid = await seedOrder({
        code: "#A07", status: "awaiting_deposit", createdAt: hoursAgo(49), closedAt: null,
      });
      await db.update(orders).set({ depositPaid: true }).where(eq(orders.id, paid.id));
      const failed = await seedOrder({
        code: "#A08", status: "cancelled", createdAt: hoursAgo(48), closedAt: hoursAgo(25),
      });
      const remove = storage.deleteObjects.bind(storage);
      const deletion = vi.spyOn(storage, "deleteObjects").mockImplementation(async (keys) => {
        if (keys.includes(failed.origKey)) throw new Error("storage unavailable");
        await remove(keys);
      });
      const res = await runCleanup({ db, storage }, now);
      expect(res.failedPurgeGroups).toBe(1);
      const [paidRow] = await db.select().from(orders).where(eq(orders.id, paid.id));
      expect(paidRow.status).toBe("awaiting_deposit");
      const [pending] = await db.select().from(orders).where(eq(orders.id, failed.id));
      expect(pending.filesPurgedAt).toBeNull();
      deletion.mockRestore();
      expect((await runCleanup({ db, storage }, now)).purgedOrders).toBe(1);
      expect(res.expiredDepositOrders).toBe(1);
      expect(res.purgedOrders).toBe(2);
      expect(res.deletedFilesCount).toBe(4);

      // o1, o2, o3, o4 files still exist
      expect(await storage.exists(o1.origKey)).toBe(true);
      expect(await storage.exists(o2.origKey)).toBe(true);
      expect(await storage.exists(o3.origKey)).toBe(true);
      expect(await storage.exists(o4.origKey)).toBe(true);

      // o3 became cancelled with closedAt = now
      const [o3Row] = await db.select().from(orders).where(eq(orders.id, o3.id));
      expect(o3Row.status).toBe("cancelled");
      expect(o3Row.filesPurgedAt).toBeNull();

      // o5 & o6 files deleted, rows preserved with filesPurgedAt stamped
      expect(await storage.exists(o5.origKey)).toBe(false);
      expect(await storage.exists(o5.bundledKey)).toBe(false);
      expect(await storage.exists(o6.origKey)).toBe(false);

      const [o5Row] = await db.select().from(orders).where(eq(orders.id, o5.id));
      expect(o5Row.estimatedPriceVnd).toBe(60000);
      expect(o5Row.filesPurgedAt).not.toBeNull();
    } finally {
      await client.close();
    }
  });

  it("purges support chat and bug report image attachments >= 14 days old while keeping text intact", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "photocopy-support-cleanup-"));
    tempDirs.push(dir);
    const storage = new LocalFileStorage(dir);
    const { db, client } = await createInMemoryTestDb();

    const now = new Date("2026-12-15T12:00:00Z");
    const daysAgo = (d: number) => new Date(now.getTime() - d * 24 * 3600 * 1000);

    try {
      const [customer] = await db
        .insert(customerAccounts)
        .values({
          phone: "0912345678",
          email: "khach@example.com",
          displayName: "Khách Test",
          passwordHash: "hash",
        })
        .returning();

      const [conv] = await db
        .insert(supportConversations)
        .values({
          customerAccountId: customer.id,
          lastMessagePreview: "Mới",
          lastMessageAt: daysAgo(2),
        })
        .returning();

      const oldChatKey = "support/customer/old-chat.webp";
      const freshChatKey = "support/customer/fresh-chat.webp";
      const oldBugKey = "support/customer/old-bug.png";
      const freshBugKey = "support/customer/fresh-bug.png";

      await Promise.all([
        storage.putObject(oldChatKey, new TextEncoder().encode("img1"), "image/webp"),
        storage.putObject(freshChatKey, new TextEncoder().encode("img2"), "image/webp"),
        storage.putObject(oldBugKey, new TextEncoder().encode("img3"), "image/png"),
        storage.putObject(freshBugKey, new TextEncoder().encode("img4"), "image/png"),
      ]);

      const [oldMsg] = await db
        .insert(supportMessages)
        .values({
          conversationId: conv.id,
          seq: 1,
          senderRole: "customer",
          body: "Tin nhắn cũ có ảnh",
          attachmentKeys: [oldChatKey],
          createdAt: daysAgo(15),
        })
        .returning();

      const [freshMsg] = await db
        .insert(supportMessages)
        .values({
          conversationId: conv.id,
          seq: 2,
          senderRole: "counter",
          body: "Tin nhắn mới có ảnh",
          attachmentKeys: [freshChatKey],
          createdAt: daysAgo(3),
        })
        .returning();

      const [oldBug] = await db
        .insert(bugReports)
        .values({
          customerAccountId: customer.id,
          title: "Lỗi cũ",
          description: "Mô tả lỗi cũ",
          pagePath: "/tai-nha",
          deviceInfo: "Chrome",
          attachmentKeys: [oldBugKey],
          createdAt: daysAgo(14),
          updatedAt: daysAgo(14),
        })
        .returning();

      const [freshBug] = await db
        .insert(bugReports)
        .values({
          customerAccountId: customer.id,
          title: "Lỗi mới",
          description: "Mô tả lỗi mới",
          pagePath: "/",
          deviceInfo: "Safari",
          attachmentKeys: [freshBugKey],
          createdAt: daysAgo(5),
          updatedAt: daysAgo(5),
        })
        .returning();

      const res = await runCleanup({ db, storage }, now);
      expect(res.purgedSupportAttachmentsCount).toBe(2);

      expect(await storage.exists(oldChatKey)).toBe(false);
      expect(await storage.exists(oldBugKey)).toBe(false);
      expect(await storage.exists(freshChatKey)).toBe(true);
      expect(await storage.exists(freshBugKey)).toBe(true);

      const [oldMsgRow] = await db
        .select()
        .from(supportMessages)
        .where(eq(supportMessages.id, oldMsg.id));
      expect(oldMsgRow.body).toBe("Tin nhắn cũ có ảnh");
      expect(oldMsgRow.attachmentsPurgedAt).not.toBeNull();

      const [freshMsgRow] = await db
        .select()
        .from(supportMessages)
        .where(eq(supportMessages.id, freshMsg.id));
      expect(freshMsgRow.attachmentsPurgedAt).toBeNull();

      const [oldBugRow] = await db
        .select()
        .from(bugReports)
        .where(eq(bugReports.id, oldBug.id));
      expect(oldBugRow.title).toBe("Lỗi cũ");
      expect(oldBugRow.attachmentsPurgedAt).not.toBeNull();

      const [freshBugRow] = await db
        .select()
        .from(bugReports)
        .where(eq(bugReports.id, freshBug.id));
      expect(freshBugRow.attachmentsPurgedAt).toBeNull();
    } finally {
      await client.close();
    }
  });

  it("applies owner-configured retentionHours (e.g. 6h and 72h) to closed orders", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "photocopy-retention-"));
    tempDirs.push(dir);
    const storage = new LocalFileStorage(dir);
    const { db, client } = await createInMemoryTestDb();

    const now = new Date("2026-12-16T10:00:00Z");
    const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600 * 1000);

    try {
      async function seedClosed(code: string, closedHoursAgo: number) {
        const origKey = `uploads/${code}.pdf`;
        await storage.putObject(origKey, new TextEncoder().encode("pdf"), "application/pdf");
        const [orderRow] = await db
          .insert(orders)
          .values({
            pickupCode: code,
            businessDate: "2026-12-15",
            customerName: "Minh",
            customerPhone: "0901234567",
            phoneLast4: "4567",
            accessTokenHash: `hash-${code}`,
            status: "picked_up",
            isPriceEstimate: false,
            estimatedPriceVnd: 10000,
            createdAt: hoursAgo(closedHoursAgo + 1),
            closedAt: hoursAgo(closedHoursAgo),
          })
          .returning();
        await db.insert(printJobs).values({
          orderId: orderRow.id,
          sortOrder: 0,
          jobKind: "pdf",
          originalFilenames: [`${code}.pdf`],
          r2OriginalKeys: [origKey],
          r2PrintPdfKey: origKey,
          totalSizeBytes: 3,
          detectedPages: 1,
          jobPriceVnd: 10000,
        });
        return { id: orderRow.id, origKey };
      }

      const closed7h = await seedClosed("#R01", 7);
      const closed4h = await seedClosed("#R02", 4);
      const closed30h = await seedClosed("#R03", 30);

      // With retentionHours = 72, all three (7h, 4h, 30h) stay preserved
      await db
        .update(shopSettings)
        .set({ retentionHours: 72 })
        .where(eq(shopSettings.id, 1));
      const keepAll = await runCleanup({ db, storage }, now);
      expect(keepAll.purgedOrders).toBe(0);
      expect(await storage.exists(closed30h.origKey)).toBe(true);

      // Lower retentionHours to 6 -> 30h and 7h purge, 4h stays preserved
      await db
        .update(shopSettings)
        .set({ retentionHours: 6 })
        .where(eq(shopSettings.id, 1));
      const purgeTwo = await runCleanup({ db, storage }, now);
      expect(purgeTwo.purgedOrders).toBe(2);
      expect(await storage.exists(closed30h.origKey)).toBe(false);
      expect(await storage.exists(closed7h.origKey)).toBe(false);
      expect(await storage.exists(closed4h.origKey)).toBe(true);
    } finally {
      await client.close();
    }
  });
});
