import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { deflateRawSync } from "node:zlib";
import { eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { createInMemoryTestDb } from "@/db";
import { orders, uploadBatches } from "@/db/schema";
import { resolveJobFileKey } from "@/server/counter";
import {
  cancelOrderByCustomer,
  createOrder,
  getAuthorizedOrderDetails,
  submitUploadedOrder,
} from "@/server/orders";
import { issueUploadBatch } from "@/server/upload-batch";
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

function makeMiniPptxBytes(slideCount: number): Uint8Array {
  const sldIds = Array.from(
    { length: slideCount },
    (_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`,
  ).join("");
  const nameBytes = Buffer.from("ppt/presentation.xml", "utf8");
  const rawBytes = Buffer.from(
    `<p:presentation><p:sldIdLst>${sldIds}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`,
    "utf8",
  );
  const payload = deflateRawSync(rawBytes);

  const local = Buffer.alloc(30 + nameBytes.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(payload.length, 18);
  local.writeUInt32LE(rawBytes.length, 22);
  local.writeUInt16LE(nameBytes.length, 26);
  nameBytes.copy(local, 30);

  const cd = Buffer.alloc(46 + nameBytes.length);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(20, 4);
  cd.writeUInt16LE(20, 6);
  cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(payload.length, 20);
  cd.writeUInt32LE(rawBytes.length, 24);
  cd.writeUInt16LE(nameBytes.length, 28);
  cd.writeUInt32LE(0, 42);
  nameBytes.copy(cd, 46);

  const offset = local.length + payload.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return new Uint8Array(Buffer.concat([local, payload, cd, eocd]));
}

describe("Order creation, bundling & cancellation lifecycle", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })),
    );
    tempDirs.length = 0;
  });

  it("rejects unreadable PDFs and binds a retry to one uploaded batch", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "photocopy-retry-"));
    tempDirs.push(dir);
    const storage = new LocalFileStorage(dir);
    const { db, client } = await createInMemoryTestDb();
    try {
      const key = "uploads/retry.pdf";
      const pdf = await makePdfBytes(2);
      const body = {
        customerName: "Minh",
        customerPhone: "0901234567",
        orderChannel: "direct",
        uploadProof: await issueUploadBatch(db, [key], null),
        jobs: [{
          jobKind: "pdf",
          storageKeys: [key],
          originalFilenames: ["retry.pdf"],
          totalSizeBytes: pdf.byteLength,
          detectedPages: 5,
        }],
      };
      const deps = { db, storage };
      await storage.putObject(key, new Uint8Array([1, 2, 3]));
      await expect(submitUploadedOrder(deps, body, null)).rejects.toThrow("PDF");
      await storage.putObject(key, pdf);
      await expect(submitUploadedOrder(deps, body, "another-account")).rejects.toThrow("Phiên");
      await expect(submitUploadedOrder(deps, {
        ...body, jobs: [{ ...body.jobs[0], storageKeys: ["uploads/other.pdf"] }],
      }, null)).rejects.toThrow("Phiên");
      let quotaUses = 0;
      const consume = async () => { quotaUses++; };
      const first = await submitUploadedOrder(deps, body, null, consume);
      const retry = await submitUploadedOrder(deps, body, null, consume);
      expect(quotaUses).toBe(1);
      expect(first.replay).toBe(false);
      // Verify submissionHash omits default paperOrientation so retries across deploys do not 409
      const legacyPreDeployHash = crypto
        .createHash("sha256")
        .update(
          JSON.stringify({
            customerName: "Minh",
            customerPhone: "0901234567",
            orderChannel: "direct",
            jobs: [
              {
                jobKind: "pdf",
                storageKeys: [key],
                originalFilenames: ["retry.pdf"],
                totalSizeBytes: pdf.byteLength,
                detectedPages: 5,
                copies: 1,
                colorMode: "bw",
                sides: "duplex",
                paperSize: "A4",
                coverType: "none",
                pageRange: "all",
                pagesPerSide: 1,
                finishing: "none",
                bindingGutter: false,
              },
            ],
          }),
        )
        .digest("hex");
      expect(first.order.submissionHash).toBe(legacyPreDeployHash);
      expect(retry.replay).toBe(true);
      expect(retry.order.id).toBe(first.order.id);
      expect(retry.rawAccessToken).toBe(first.rawAccessToken);
      // Explicit auto matches legacy pre-deploy payload without paperOrientation
      const retryWithAuto = await submitUploadedOrder(
        deps,
        {
          ...body,
          jobs: [{ ...body.jobs[0], paperOrientation: "auto" }],
        },
        null,
        consume,
      );
      expect(retryWithAuto.replay).toBe(true);
      expect(retryWithAuto.order.id).toBe(first.order.id);
      // Explicit landscape changes submission identity and must be rejected
      await expect(
        submitUploadedOrder(
          deps,
          {
            ...body,
            jobs: [{ ...body.jobs[0], paperOrientation: "landscape" }],
          },
          null,
        ),
      ).rejects.toThrow("đơn khác");
      await expect(submitUploadedOrder(deps, {
        ...body, customerName: "Lan",
      }, null)).rejects.toThrow("đơn khác");
      expect(await db.select().from(orders)).toHaveLength(1);
      await db.update(uploadBatches).set({ expiresAt: new Date(0) });
      await expect(submitUploadedOrder(deps, body, null)).rejects.toThrow("hết hạn");
    } finally {
      await client.close();
    }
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
              paperOrientation: "landscape",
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
      expect(created1.printJobs[0].paperOrientation).toBe("auto");
      expect(created1.printJobs[1].detectedPages).toBe(2);
      expect(created1.printJobs[1].paperOrientation).toBe("landscape");
      expect(created1.printJobs[1].r2PrintPdfKey).toMatch(/^bundled\//);

      const bundledPdf = await storage.getObject(
        created1.printJobs[1].r2PrintPdfKey!,
      );
      expect(await countPdfPages(bundledPdf)).toBe(2);
      const bundledDoc = await PDFDocument.load(bundledPdf);
      expect(bundledDoc.getPage(0).getSize().width).toBeGreaterThan(
        bundledDoc.getPage(0).getSize().height,
      );

      const details1 = await getAuthorizedOrderDetails(db, created1.order.id);
      expect(details1?.printJobs[0].paperOrientation).toBe("auto");
      expect(details1?.printJobs[1].paperOrientation).toBe("landscape");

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

  it("authoritatively detects .pptx slide count on server and computes sheet estimate", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "photocopy-pptx-"));
    tempDirs.push(dir);
    const storage = new LocalFileStorage(dir);
    const { db, client } = await createInMemoryTestDb();

    try {
      const pptxBytes = makeMiniPptxBytes(10);
      const pptxKey = "uploads/2026-12-12/slides.pptx";
      await storage.putObject(
        pptxKey,
        pptxBytes,
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      );

      const created = await createOrder(
        { db, storage },
        {
          customerName: "An",
          customerPhone: "0912345678",
          orderChannel: "direct",
          jobs: [
            {
              jobKind: "office",
              storageKeys: [pptxKey],
              originalFilenames: ["slides.pptx"],
              totalSizeBytes: pptxBytes.byteLength,
              detectedPages: 99, // spoofed count; server should inspect OOXML -> 10
              copies: 1,
              colorMode: "bw",
              sides: "duplex",
              paperSize: "A4",
              coverType: "none",
              pageRange: "all",
              pagesPerSide: 2,
              finishing: "none",
            },
          ],
        },
      );

      expect(created.printJobs).toHaveLength(1);
      expect(created.printJobs[0].detectedPages).toBe(10);
      // 10 slides at 2-up = 5 sides -> 2 duplex + 1 simplex -> 2*600 + 500 = 1700 -> rounded 2000đ
      expect(created.order.estimatedPriceVnd).toBe(2000);
      expect(created.order.isPriceEstimate).toBe(true);
    } finally {
      await client.close();
    }
  });

  it("generates a separate gutter-scaled print PDF when bindingGutter is enabled on a PDF job", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "photocopy-gutter-"));
    tempDirs.push(dir);
    const storage = new LocalFileStorage(dir);
    const { db, client } = await createInMemoryTestDb();

    try {
      const pdfBytes = await makePdfBytes(12);
      const pdfKey = "uploads/2026-12-12/thesis.pdf";
      await storage.putObject(pdfKey, pdfBytes, "application/pdf");

      const created = await createOrder(
        { db, storage },
        {
          customerName: "Binh",
          customerPhone: "0912345679",
          orderChannel: "direct",
          jobs: [
            {
              jobKind: "pdf",
              storageKeys: [pdfKey],
              originalFilenames: ["thesis.pdf"],
              totalSizeBytes: pdfBytes.byteLength,
              detectedPages: 12,
              copies: 1,
              colorMode: "bw",
              sides: "duplex",
              paperSize: "A4",
              coverType: "none",
              pageRange: "all",
              pagesPerSide: 1,
              finishing: "spiral_bind",
              bindingGutter: true,
            },
          ],
        },
      );

      expect(created.printJobs).toHaveLength(1);
      const job = created.printJobs[0];
      expect(job.bindingGutter).toBe(true);
      expect(job.r2PrintPdfKey).toMatch(/^bundled\/.*-gutter\.pdf$/);
      expect(job.r2PrintPdfKey).not.toBe(job.r2OriginalKeys[0]);
      expect(await storage.exists(job.r2PrintPdfKey!)).toBe(true);
      expect(await storage.exists(job.r2OriginalKeys[0])).toBe(true);
      const scaledBytes = await storage.getObject(job.r2PrintPdfKey!);
      expect(await countPdfPages(scaledBytes)).toBe(12);
    } finally {
      await client.close();
    }
  });

  it("converts .docx to PDF via Gotenberg, applies bindingGutter, and serves .pdf download filename", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "photocopy-office-pdf-"));
    tempDirs.push(dir);
    const storage = new LocalFileStorage(dir);
    const { db, client } = await createInMemoryTestDb();

    try {
      const docxKey = "uploads/2026-12-13/Luan_Van_Tot_Nghiep.docx";
      const fakeDocxBytes = new Uint8Array([80, 75, 3, 4, 20, 0]);
      await storage.putObject(
        docxKey,
        fakeDocxBytes,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      );

      const convertedPdf = await makePdfBytes(6);
      const mockGotenbergFetch: typeof fetch = async () =>
        new Response(new Uint8Array(convertedPdf), {
          status: 200,
          headers: { "Content-Type": "application/pdf" },
        });

      const created = await createOrder(
        { db, storage },
        {
          customerName: "Cường",
          customerPhone: "0912345688",
          orderChannel: "direct",
          jobs: [
            {
              jobKind: "office",
              storageKeys: [docxKey],
              originalFilenames: ["Luan_Van_Tot_Nghiep.docx"],
              totalSizeBytes: fakeDocxBytes.byteLength,
              detectedPages: 2, // should be overridden by authoritative Gotenberg PDF pageCount = 6
              copies: 1,
              colorMode: "bw",
              sides: "duplex",
              paperSize: "A4",
              coverType: "none",
              pageRange: "all",
              pagesPerSide: 1,
              finishing: "spiral_bind",
              bindingGutter: true,
            },
          ],
        },
        {
          converterOptions: {
            converterUrl: "http://127.0.0.1:3100",
            fetchImpl: mockGotenbergFetch,
          },
        },
      );

      expect(created.printJobs).toHaveLength(1);
      const job = created.printJobs[0];
      expect(job.detectedPages).toBe(6);
      expect(job.r2PrintPdfKey).toMatch(/^bundled\/.*-office\.pdf$/);
      expect(await storage.exists(job.r2PrintPdfKey!)).toBe(true);
      expect(await storage.exists(job.r2OriginalKeys[0])).toBe(true);

      const savedBytes = await storage.getObject(job.r2PrintPdfKey!);
      expect(await countPdfPages(savedBytes)).toBe(6);

      const resolvedPdf = await resolveJobFileKey(
        db,
        created.order.id,
        job.id,
        "print_pdf",
      );
      expect(resolvedPdf).toEqual({
        key: job.r2PrintPdfKey,
        filename: "Luan_Van_Tot_Nghiep.pdf",
      });
    } finally {
      await client.close();
    }
  });

  it("preserves per-image landscape orientation by default when paperOrientation is auto/omitted", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "photocopy-auto-img-"));
    tempDirs.push(dir);
    const storage = new LocalFileStorage(dir);
    const { db, client } = await createInMemoryTestDb();
    try {
      const portraitImg = await makePngBytes(); // 300x400
      const landscapeImg = new Uint8Array(
        await sharp({
          create: {
            width: 800,
            height: 400,
            channels: 3,
            background: { r: 240, g: 245, b: 255 },
          },
        })
          .png()
          .toBuffer(),
      );

      const pKey = "uploads/2026-12-20/p.png";
      const lKey = "uploads/2026-12-20/l.png";
      await storage.putObject(pKey, portraitImg, "image/png");
      await storage.putObject(lKey, landscapeImg, "image/png");

      const created = await createOrder(
        { db, storage },
        {
          customerName: "An",
          customerPhone: "0901122334",
          jobs: [
            {
              jobKind: "image_bundle",
              storageKeys: [pKey, lKey],
              originalFilenames: ["p.png", "l.png"],
              totalSizeBytes: portraitImg.byteLength + landscapeImg.byteLength,
              copies: 1,
              colorMode: "color",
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

      expect(created.printJobs[0].paperOrientation).toBe("auto");
      const bundledBytes = await storage.getObject(
        created.printJobs[0].r2PrintPdfKey!,
      );
      const doc = await PDFDocument.load(bundledBytes);
      expect(doc.getPage(0).getSize().height).toBeGreaterThan(
        doc.getPage(0).getSize().width,
      );
      expect(doc.getPage(1).getSize().width).toBeGreaterThan(
        doc.getPage(1).getSize().height,
      );
    } finally {
      await client.close();
    }
  });
});
