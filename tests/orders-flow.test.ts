import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { createInMemoryTestDb } from "@/db";
import { orders } from "@/db/schema";
import {
  cancelOrderByCustomer,
  createOrder,
  getAuthorizedOrderDetails,
} from "@/server/orders";
import { countPdfPages } from "@/server/pdf-bundler";
import { LocalFileStorage } from "@/storage";

async function makePdfBytes(pageCount: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) {
    doc.addPage([595, 842]);
  }
  return doc.save();
}

async function makePngBytes(): Promise<Uint8Array> {
  const buf = await sharp({
    create: {
      width: 300,
      height: 400,
      channels: 3,
      background: { r: 255, g: 255, b: 255 },
    },
  })
    .png()
    .toBuffer();
  return new Uint8Array(buf);
}

describe("Order creation, bundling & cancellation lifecycle", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })),
    );
    tempDirs.length = 0;
  });

  it("creates orders with authoritative page counts, bundles images, assigns sequential codes, and enforces cancel lock", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "photocopy-orders-"));
    tempDirs.push(dir);
    const storage = new LocalFileStorage(dir);
    const { db, client } = await createInMemoryTestDb();

    try {
      const pdfBytes = await makePdfBytes(3);
      const imgBytes = await makePngBytes();

      const pdfKey = "uploads/2026-12-06/doc1.pdf";
      const img1Key = "uploads/2026-12-06/img1.png";
      const img2Key = "uploads/2026-12-06/img2.png";
      await storage.putObject(pdfKey, pdfBytes, "application/pdf");
      await storage.putObject(img1Key, imgBytes, "image/png");
      await storage.putObject(img2Key, imgBytes, "image/png");

      // Order 1: below 50,000 threshold -> queued
      const created1 = await createOrder(
        { db, storage },
        {
          customerName: "Minh",
          customerPhone: "0901234567",
          jobs: [
            {
              jobKind: "pdf",
              storageKeys: [pdfKey],
              originalFilenames: ["doc1.pdf"],
              totalSizeBytes: pdfBytes.byteLength,
              detectedPages: 999, // intentionally spoofed client count; server must override to 3
              copies: 1,
              colorMode: "bw",
              sides: "duplex",
              paperSize: "A4",
              coverType: "none",
              pageRange: "all",
              pagesPerSide: 1,
              finishing: "none",
            },
            {
              jobKind: "image_bundle",
              storageKeys: [img1Key, img2Key],
              originalFilenames: ["img1.png", "img2.png"],
              totalSizeBytes: imgBytes.byteLength * 2,
              copies: 1,
              colorMode: "bw",
              sides: "simplex",
              paperSize: "A4",
              coverType: "none",
              pageRange: "all",
              pagesPerSide: 1,
              finishing: "none",
            },
          ],
        },
      );

      expect(created1.order.status).toBe("queued");
      expect(created1.order.pickupCode).toMatch(/^#[A-Z]01$/);
      expect(created1.printJobs).toHaveLength(2);
      expect(created1.printJobs[0].detectedPages).toBe(3);
      expect(created1.printJobs[1].detectedPages).toBe(2);
      expect(created1.printJobs[1].r2PrintPdfKey).toMatch(/^bundled\//);

      const bundledPdf = await storage.getObject(
        created1.printJobs[1].r2PrintPdfKey!,
      );
      expect(await countPdfPages(bundledPdf)).toBe(2);

      // Order 2: >= 50,000 threshold -> awaiting_deposit and sequential code #?02
      const bigPdfBytes = await makePdfBytes(100);
      const bigPdfKey = "uploads/2026-12-06/big.pdf";
      await storage.putObject(bigPdfKey, bigPdfBytes, "application/pdf");

      const created2 = await createOrder(
        { db, storage },
        {
          customerName: "Lan",
          customerPhone: "0987654321",
          jobs: [
            {
              jobKind: "pdf",
              storageKeys: [bigPdfKey],
              originalFilenames: ["big.pdf"],
              totalSizeBytes: bigPdfBytes.byteLength,
              copies: 2,
              colorMode: "bw",
              sides: "duplex",
              paperSize: "A4",
              coverType: "none",
              pageRange: "all",
              pagesPerSide: 1,
              finishing: "spiral_bind",
            },
          ],
        },
      );

      expect(created2.order.status).toBe("awaiting_deposit");
      expect(created2.order.pickupCode).toMatch(/^#[A-Z]02$/);

      const details = await getAuthorizedOrderDetails(db, created1.order.id);
      expect(details?.canCancel).toBe(true);
      expect(details?.payment.transferMemo).toBe(
        `IN ${created1.order.pickupCode.slice(1)}`,
      );

      // Cancel Order 1 while queued -> succeeds
      const cancelOk = await cancelOrderByCustomer({ db }, created1.order.id);
      expect(cancelOk.ok).toBe(true);

      // Order 2 moves to printing -> customer cancel must be rejected
      await db
        .update(orders)
        .set({ status: "printing" })
        .where(eq(orders.id, created2.order.id));
      const cancelBlocked = await cancelOrderByCustomer(
        { db },
        created2.order.id,
      );
      expect(cancelBlocked).toEqual({
        ok: false,
        reason: "already_started",
        status: "printing",
      });
    } finally {
      await client.close();
    }
  });
});
