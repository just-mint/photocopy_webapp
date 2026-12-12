import heicConvert from "heic-convert";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";

const A4_WIDTH_PT = 595.28;
const A4_HEIGHT_PT = 841.89;
const PAGE_MARGIN_PT = 24;

export async function countPdfPages(
  pdfBytes: Uint8Array,
): Promise<number | null> {
  try {
    const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
    return doc.getPageCount();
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

    const isLandscape = imgWidth > imgHeight;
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
