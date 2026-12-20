import heicConvert from "heic-convert";
import { PDFArray, PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { resolvePageRangePages } from "@/domain/pricing";
import type { PagesPerSide, PaperOrientation, SidesMode } from "@/domain/types";

const A4_WIDTH_PT = 595.28;
const A4_HEIGHT_PT = 841.89;
const PAGE_MARGIN_PT = 24;

export async function countPdfPages(
  pdfBytes: Uint8Array,
): Promise<number | null> {
  try {
    const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
    if (!doc.isEncrypted) return doc.getPageCount();

    // pdf-lib can inspect the page tree even when opening requires a password.
    // Ask the same reader as the preview to open encrypted files without one.
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = pdfjs.getDocument({ data: new Uint8Array(pdfBytes) });
    try {
      return (await task.promise).numPages;
    } finally {
      await task.destroy();
    }
  } catch {
    return null;
  }
}

export interface BundleImageInput {
  filename: string;
  bytes: Uint8Array;
}

export async function bundleImagesToA4Pdf(
  images: BundleImageInput[],
  options?: { paperOrientation?: PaperOrientation },
): Promise<{ pdfBytes: Uint8Array; pageCount: number }> {
  if (images.length === 0) {
    throw new Error("Cần ít nhất 1 ảnh để gộp thành PDF.");
  }

  const pdfDoc = await PDFDocument.create();

  for (const image of images) {
    const lowerName = image.filename.toLowerCase();
    let inputBuffer = Buffer.from(image.bytes);

    if (lowerName.endsWith(".heic") || lowerName.endsWith(".heif")) {
      const converted = await heicConvert({
        buffer: inputBuffer,
        format: "JPEG",
        quality: 0.9,
      });
      inputBuffer = Buffer.from(converted);
    }

    const { data: jpegBuffer, info } = await sharp(inputBuffer)
      .rotate()
      .resize(2480, 3508, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 90 })
      .toBuffer({ resolveWithObject: true });

    const embedded = await pdfDoc.embedJpg(jpegBuffer);
    const imgWidth = info.width || embedded.width;
    const imgHeight = info.height || embedded.height;

    const isLandscape =
      options?.paperOrientation === "landscape"
        ? true
        : options?.paperOrientation === "portrait"
          ? false
          : imgWidth > imgHeight;
    const pageWidth = isLandscape ? A4_HEIGHT_PT : A4_WIDTH_PT;
    const pageHeight = isLandscape ? A4_WIDTH_PT : A4_HEIGHT_PT;
    const page = pdfDoc.addPage([pageWidth, pageHeight]);

    const maxDrawWidth = pageWidth - PAGE_MARGIN_PT * 2;
    const maxDrawHeight = pageHeight - PAGE_MARGIN_PT * 2;
    const scale = Math.min(maxDrawWidth / imgWidth, maxDrawHeight / imgHeight);
    const drawWidth = imgWidth * scale;
    const drawHeight = imgHeight * scale;

    page.drawImage(embedded, {
      x: (pageWidth - drawWidth) / 2,
      y: (pageHeight - drawHeight) / 2,
      width: drawWidth,
      height: drawHeight,
    });
  }

  const pdfBytes = await pdfDoc.save();
  return { pdfBytes, pageCount: images.length };
}

export interface BindingGutterOptions {
  sides: SidesMode;
  pageRange: string;
  pagesPerSide: PagesPerSide;
  scale?: number;
  spineMarginRatio?: number;
}

/**
 * Gently scales down selected pages and shifts them away from the binding spine
 * (left on front/simplex faces, right on duplex back faces) for bound booklets.
 */
export async function applyBindingGutterToPdf(
  pdfBytes: Uint8Array,
  options: BindingGutterOptions,
): Promise<Uint8Array> {
  const scale = options.scale ?? 0.94;
  const spineMarginRatio = options.spineMarginRatio ?? 0.05;
  const outerRatio = Math.max(0, 1 - scale - spineMarginRatio);

  const srcDoc = await PDFDocument.load(pdfBytes);
  const outDoc = await PDFDocument.create();
  const srcPages = srcDoc.getPages();
  const totalPages = srcPages.length;

  const selectedPages = resolvePageRangePages(options.pageRange, totalPages);
  const selectedOrderMap = new Map<number, number>(
    selectedPages.map((pageNum, idx) => [pageNum, idx]),
  );

  for (let i = 0; i < totalPages; i++) {
    const srcPage = srcPages[i];
    const pageNumber = i + 1;
    const { width, height } = srcPage.getSize();
    const outPage = outDoc.addPage([width, height]);
    const rotation = srcPage.getRotation();
    if (rotation.angle !== 0) {
      outPage.setRotation(rotation);
    }

    const contents = srcPage.node.Contents();
    const hasContents =
      Boolean(contents) &&
      !(contents instanceof PDFArray && contents.size() === 0);

    if (!hasContents) {
      continue;
    }

    const selIdx = selectedOrderMap.get(pageNumber);
    const embedded = await outDoc.embedPage(srcPage);
    if (selIdx === undefined) {
      outPage.drawPage(embedded, { x: 0, y: 0, width, height });
    } else {
      const faceIdx = Math.floor(selIdx / Math.max(1, options.pagesPerSide));
      const isBackFace = options.sides === "duplex" && faceIdx % 2 === 1;
      const drawW = width * scale;
      const drawH = height * scale;
      const x = isBackFace ? width * outerRatio : width * spineMarginRatio;
      const y = (height - drawH) / 2;
      outPage.drawPage(embedded, { x, y, width: drawW, height: drawH });
    }
  }

  return outDoc.save();
}
