import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";
import {
  analyzeRgbaPagePixels,
  type DocumentPreflightReport,
  type PdfPagePreflightMetric,
} from "@/domain/preflight";
import { loadPdfJs } from "./pdf-renderer";

const MAX_PREFLIGHT_SCAN_PAGES = 100;
const MAX_SCAN_DIM = 200;

export interface ScanPdfPreflightOptions {
  signal?: AbortSignal;
  onPageCount?: (totalPages: number) => void;
}

/**
 * Scans up to the first 100 pages of a PDF locally inside the pdf.js worker
 * at ~200px thumbnail resolution to detect blank pages, color usage,
 * orientation, and binding-edge margin density.
 */
export async function scanPdfPreflightInBrowser(
  file: File,
  options?: ScanPdfPreflightOptions,
): Promise<Extract<DocumentPreflightReport, { kind: "pdf" }>> {
  const objectUrl = URL.createObjectURL(file);
  let loadingTask: PDFDocumentLoadingTask | null = null;
  let doc: PDFDocumentProxy | null = null;

  try {
    if (options?.signal?.aborted) {
      throw new DOMException("Preflight aborted", "AbortError");
    }

    const pdfjs = await loadPdfJs();
    loadingTask = pdfjs.getDocument({
      url: objectUrl,
      disableAutoFetch: true,
      disableStream: false,
    });
    doc = await loadingTask.promise;

    if (options?.signal?.aborted) {
      throw new DOMException("Preflight aborted", "AbortError");
    }

    const totalPages = Math.max(1, doc.numPages);
    options?.onPageCount?.(totalPages);

    const scanLimit = Math.min(totalPages, MAX_PREFLIGHT_SCAN_PAGES);
    const pages: PdfPagePreflightMetric[] = [];
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      return { kind: "pdf", totalPages, scannedPages: 0, pages: [] };
    }

    for (let pageNum = 1; pageNum <= scanLimit; pageNum++) {
      if (options?.signal?.aborted) {
        throw new DOMException("Preflight aborted", "AbortError");
      }

      const page = await doc.getPage(pageNum);
      try {
        const baseViewport = page.getViewport({ scale: 1 });
        const maxSide = Math.max(1, baseViewport.width, baseViewport.height);
        const scale = MAX_SCAN_DIM / maxSide;
        const viewport = page.getViewport({ scale });

        const targetW = Math.max(16, Math.round(viewport.width));
        const targetH = Math.max(16, Math.round(viewport.height));
        if (canvas.width !== targetW) canvas.width = targetW;
        if (canvas.height !== targetH) canvas.height = targetH;

        ctx.fillStyle = "#FFFFFF";
        ctx.fillRect(0, 0, targetW, targetH);

        await page.render({
          canvasContext: ctx,
          canvas,
          viewport,
        }).promise;

        const imageData = ctx.getImageData(0, 0, targetW, targetH);
        const metric = analyzeRgbaPagePixels(
          imageData.data,
          targetW,
          targetH,
          baseViewport.width,
          baseViewport.height,
          pageNum,
        );
        pages.push(metric);
      } finally {
        try {
          page.cleanup();
        } catch {
          // ignore cleanup error
        }
      }

      if (pageNum % 4 === 0 && pageNum < scanLimit) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }

    return {
      kind: "pdf",
      totalPages,
      scannedPages: pages.length,
      pages,
    };
  } finally {
    if (doc) {
      try {
        await doc.cleanup();
      } catch {
        // ignore cleanup error
      }
    }
    if (loadingTask) {
      try {
        await loadingTask.destroy();
      } catch {
        // ignore destroy error
      }
    }
    URL.revokeObjectURL(objectUrl);
  }
}

const MAX_ONDEMAND_ORIENTATION_PAGES = 40;

/**
 * Reads page dimensions only (no canvas rendering) for selected PDF pages beyond
 * the initial 100-page preflight scan so auto preview orientation stays accurate.
 */
export async function readPdfPageOrientationsInBrowser(
  file: File,
  pageNumbers: number[],
  signal?: AbortSignal,
): Promise<Record<number, "portrait" | "landscape">> {
  const unique = Array.from(
    new Set(pageNumbers.filter((n) => Number.isInteger(n) && n >= 1)),
  ).sort((a, b) => a - b);
  if (unique.length === 0) return {};

  const sampled =
    unique.length <= MAX_ONDEMAND_ORIENTATION_PAGES
      ? unique
      : Array.from({ length: MAX_ONDEMAND_ORIENTATION_PAGES }, (_, i) => {
          const idx = Math.min(
            unique.length - 1,
            Math.round((i * (unique.length - 1)) / (MAX_ONDEMAND_ORIENTATION_PAGES - 1)),
          );
          return unique[idx];
        });

  const objectUrl = URL.createObjectURL(file);
  let loadingTask: PDFDocumentLoadingTask | null = null;
  let doc: PDFDocumentProxy | null = null;

  try {
    if (signal?.aborted) return {};
    const pdfjs = await loadPdfJs();
    loadingTask = pdfjs.getDocument({
      url: objectUrl,
      disableAutoFetch: true,
      disableStream: false,
    });
    doc = await loadingTask.promise;
    if (signal?.aborted) return {};

    const result: Record<number, "portrait" | "landscape"> = {};
    for (const pageNum of sampled) {
      if (signal?.aborted) break;
      if (pageNum < 1 || pageNum > doc.numPages) continue;
      const page = await doc.getPage(pageNum);
      try {
        const vp = page.getViewport({ scale: 1 });
        result[pageNum] = vp.width > vp.height ? "landscape" : "portrait";
      } finally {
        try {
          page.cleanup();
        } catch {
          // ignore cleanup error
        }
      }
    }
    return result;
  } catch {
    return {};
  } finally {
    if (doc) {
      try {
        await doc.cleanup();
      } catch {
        // ignore cleanup error
      }
    }
    if (loadingTask) {
      try {
        await loadingTask.destroy();
      } catch {
        // ignore destroy error
      }
    }
    URL.revokeObjectURL(objectUrl);
  }
}
