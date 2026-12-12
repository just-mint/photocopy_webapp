import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { createInMemoryTestDb } from "@/db";
import { orders, printJobs } from "@/db/schema";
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
            customerName: "Guest",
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

      const res = await runCleanup({ db, storage }, now);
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
});
