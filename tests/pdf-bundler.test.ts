import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { bundleImagesToA4Pdf, countPdfPages } from "@/server/pdf-bundler";

describe("PDF bundler & page counter", () => {
  it("bundles portrait and landscape images into matching A4 PDF pages", async () => {
    const portraitPng = await sharp({
      create: {
        width: 400,
        height: 800,
        channels: 3,
        background: { r: 240, g: 240, b: 240 },
      },
    })
      .png()
      .toBuffer();

    const landscapeJpg = await sharp({
      create: {
        width: 900,
        height: 450,
        channels: 3,
        background: { r: 220, g: 230, b: 240 },
      },
    })
      .jpeg()
      .toBuffer();

    const bundled = await bundleImagesToA4Pdf([
      { filename: "page1.png", bytes: new Uint8Array(portraitPng) },
      { filename: "page2.jpg", bytes: new Uint8Array(landscapeJpg) },
    ]);

    expect(bundled.pageCount).toBe(2);
    expect(await countPdfPages(bundled.pdfBytes)).toBe(2);

    const loaded = await PDFDocument.load(bundled.pdfBytes);
    const p1 = loaded.getPage(0).getSize();
    const p2 = loaded.getPage(1).getSize();
    expect(p1.height).toBeGreaterThan(p1.width); // portrait A4
    expect(p2.width).toBeGreaterThan(p2.height); // landscape A4
  });
});
