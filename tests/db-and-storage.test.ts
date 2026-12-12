import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { verifyPin } from "@/auth/pin";
import { createInMemoryTestDb } from "@/db";
import { ensureDatabaseReady } from "@/db/bootstrap";
import { orders, pricingRules, printJobs, shopSettings } from "@/db/schema";
import { LocalFileStorage } from "@/storage";

describe("Database bootstrap & schema", () => {
  it("creates tables idempotently, seeds settings/pricing, and enforces unique pickup codes per day", async () => {
    const { db, client } = await createInMemoryTestDb();
    try {
      // Idempotent re-run should not throw or overwrite
      await ensureDatabaseReady(db);

      const [settings] = await db
        .select()
        .from(shopSettings)
        .where(eq(shopSettings.id, 1));
      expect(settings).toBeDefined();
      expect(verifyPin("1234", settings.counterPinHash)).toBe(true);
      expect(verifyPin("9999", settings.ownerPinHash)).toBe(true);

      const [rulesRow] = await db
        .select()
        .from(pricingRules)
        .where(eq(pricingRules.id, 1));
      expect(rulesRow).toBeDefined();
      expect(rulesRow.rules.paperRates.A4.bw.length).toBeGreaterThan(0);

      const [insertedOrder] = await db
        .insert(orders)
        .values({
          pickupCode: "#A01",
          businessDate: "2026-12-04",
          customerName: "Minh",
          customerPhone: "0901234567",
          phoneLast4: "4567",
          accessTokenHash: "hash-abc",
          status: "queued",
          isPriceEstimate: false,
          estimatedPriceVnd: 10000,
        })
        .returning();

      await db.insert(printJobs).values({
        orderId: insertedOrder.id,
        sortOrder: 0,
        jobKind: "pdf",
        originalFilenames: ["baitap.pdf"],
        r2OriginalKeys: ["orders/1/baitap.pdf"],
        totalSizeBytes: 204800,
        detectedPages: 10,
        copies: 2,
        jobPriceVnd: 10000,
      });

      const fetchedJobs = await db
        .select()
        .from(printJobs)
        .where(eq(printJobs.orderId, insertedOrder.id));
      expect(fetchedJobs).toHaveLength(1);
      expect(fetchedJobs[0].originalFilenames).toEqual(["baitap.pdf"]);

      // Same pickupCode + same businessDate must fail unique constraint
      await expect(
        db.insert(orders).values({
          pickupCode: "#A01",
          businessDate: "2026-12-04",
          customerName: "Lan",
          customerPhone: "0907654321",
          phoneLast4: "4321",
          accessTokenHash: "hash-def",
          status: "queued",
          isPriceEstimate: false,
          estimatedPriceVnd: 5000,
        }),
      ).rejects.toThrow();
    } finally {
      await client.close();
    }
  });
});

describe("LocalFileStorage", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })),
    );
    tempDirs.length = 0;
  });

  it("writes, reads, deletes objects and blocks path traversal", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "photocopy-storage-"));
    tempDirs.push(dir);
    const storage = new LocalFileStorage(dir);

    const payload = new TextEncoder().encode("pdf-bytes");
    await storage.putObject("orders/2026-12-04/test.pdf", payload, "application/pdf");
    const readBack = await storage.getObject("orders/2026-12-04/test.pdf");
    expect(new TextDecoder().decode(readBack)).toBe("pdf-bytes");

    await storage.deleteObjects(["orders/2026-12-04/test.pdf"]);
    await expect(
      storage.getObject("orders/2026-12-04/test.pdf"),
    ).rejects.toThrow();

    await expect(storage.getObject("../secret.txt")).rejects.toThrow();
    await expect(
      storage.createUploadTarget("orders/../../etc/passwd"),
    ).rejects.toThrow();
  });
});
