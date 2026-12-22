import { PDFDocument } from "pdf-lib";

const SHEET_DIMENSIONS_PT = {
  A4: { width: 841.89, height: 595.28 }, // landscape A4
  A3: { width: 1190.55, height: 841.89 }, // landscape A3
  A5: { width: 595.28, height: 419.53 }, // landscape A5
};

/**
 * Strictly parses a page range string ("all", "1-5, 8, 10-12") against totalPages.
 * Throws on any malformed token or out-of-bounds page so we NEVER silently print the entire document.
 */
export function resolveSelectedPages(range, totalPages) {
  if (!Number.isInteger(totalPages) || totalPages < 1) {
    throw new Error("Tệp PDF không có trang hợp lệ.");
  }

  const trimmed = String(range ?? "").trim();
  if (!trimmed || trimmed.toLowerCase() === "all") {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  const parts = trimmed
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    throw new Error("Khoảng trang không hợp lệ.");
  }

  const picked = new Set();
  for (const token of parts) {
    const span = /^(\d+)\s*-\s*(\d+)$/.exec(token);
    if (span) {
      const start = Number(span[1]);
      const end = Number(span[2]);
      if (start < 1 || end < start || end > totalPages) {
        throw new Error(
          `Khoảng trang "${token}" vượt quá số trang tài liệu (1-${totalPages}).`,
        );
      }
      for (let p = start; p <= end; p++) picked.add(p);
      continue;
    }

    if (/^\d+$/.test(token)) {
      const p = Number(token);
      if (p < 1 || p > totalPages) {
        throw new Error(
          `Trang "${token}" vượt quá số trang tài liệu (1-${totalPages}).`,
        );
      }
      picked.add(p);
      continue;
    }

    throw new Error(`Khoảng trang "${token}" không đúng định dạng.`);
  }

  if (picked.size === 0) {
    throw new Error("Không có trang hợp lệ nào được chọn.");
  }

  return Array.from(picked).sort((a, b) => a - b);
}

/**
 * Imposes 2 logical pages side-by-side onto each landscape sheet.
 */
export async function imposeTwoUpPdf(pdfBytes, options = {}) {
  const srcDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();
  const selectedPages = resolveSelectedPages(options.pageRange, totalPages);

  const dims =
    SHEET_DIMENSIONS_PT[options.paperSize] || SHEET_DIMENSIONS_PT.A4;
  const margin = 16;
  const gutter = 12;
  const slotWidth = (dims.width - margin * 2 - gutter) / 2;
  const slotHeight = dims.height - margin * 2;

  const outDoc = await PDFDocument.create();

  for (let i = 0; i < selectedPages.length; i += 2) {
    const sheet = outDoc.addPage([dims.width, dims.height]);
    const pair = [selectedPages[i], selectedPages[i + 1]].filter(Boolean);

    for (let slot = 0; slot < pair.length; slot++) {
      const srcPage = srcDoc.getPage(pair[slot] - 1);
      const { width, height } = srcPage.getSize();
      const embedded = await outDoc.embedPage(srcPage);

      const scale = Math.min(slotWidth / width, slotHeight / height);
      const drawW = width * scale;
      const drawH = height * scale;

      const slotX = margin + slot * (slotWidth + gutter);
      const x = slotX + (slotWidth - drawW) / 2;
      const y = margin + (slotHeight - drawH) / 2;

      sheet.drawPage(embedded, { x, y, width: drawW, height: drawH });
    }
  }

  return outDoc.save();
}
