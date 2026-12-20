import { PDFDocument, rgb } from "pdf-lib";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  applyBindingGutterToPdf,
  bundleImagesToA4Pdf,
  countPdfPages,
} from "@/server/pdf-bundler";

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

    // Explicit "auto" preserves per-image portrait and landscape pages
    const autoBundled = await bundleImagesToA4Pdf(
      [
        { filename: "page1.png", bytes: new Uint8Array(portraitPng) },
        { filename: "page2.jpg", bytes: new Uint8Array(landscapeJpg) },
      ],
      { paperOrientation: "auto" },
    );
    const autoLoaded = await PDFDocument.load(autoBundled.pdfBytes);
    expect(autoLoaded.getPage(0).getSize().height).toBeGreaterThan(
      autoLoaded.getPage(0).getSize().width,
    );
    expect(autoLoaded.getPage(1).getSize().width).toBeGreaterThan(
      autoLoaded.getPage(1).getSize().height,
    );

    // Explicit paperOrientation overrides per-image auto orientation
    const forcedLandscape = await bundleImagesToA4Pdf(
      [{ filename: "page1.png", bytes: new Uint8Array(portraitPng) }],
      { paperOrientation: "landscape" },
    );
    const forcedLoaded = await PDFDocument.load(forcedLandscape.pdfBytes);
    const fp1 = forcedLoaded.getPage(0).getSize();
    expect(fp1.width).toBeGreaterThan(fp1.height);

    const forcedPortrait = await bundleImagesToA4Pdf(
      [{ filename: "page2.jpg", bytes: new Uint8Array(landscapeJpg) }],
      { paperOrientation: "portrait" },
    );
    const forcedPortraitDoc = await PDFDocument.load(forcedPortrait.pdfBytes);
    const fp2 = forcedPortraitDoc.getPage(0).getSize();
    expect(fp2.height).toBeGreaterThan(fp2.width);
  });

  it("applies binding gutter scaling cleanly across drawn and blank pages in duplex and simplex", async () => {
    const src = await PDFDocument.create();
    const p1 = src.addPage([595, 842]);
    p1.drawRectangle({ x: 12, y: 100, width: 120, height: 600, color: rgb(0, 0, 0) });
    src.addPage([595, 842]); // blank page without /Contents
    const p3 = src.addPage([595, 842]);
    p3.drawRectangle({ x: 12, y: 100, width: 120, height: 600, color: rgb(0, 0, 0) });

    const srcBytes = await src.save();

    const duplexGutter = await applyBindingGutterToPdf(srcBytes, {
      sides: "duplex",
      pageRange: "all",
      pagesPerSide: 1,
    });
    expect(await countPdfPages(duplexGutter)).toBe(3);

    const simplexGutter = await applyBindingGutterToPdf(srcBytes, {
      sides: "simplex",
      pageRange: "1, 3",
      pagesPerSide: 1,
    });
    const outDoc = await PDFDocument.load(simplexGutter);
    expect(outDoc.getPageCount()).toBe(3);
    expect(outDoc.getPage(0).getSize()).toEqual({ width: 595, height: 842 });
  });
});
