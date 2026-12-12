import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist";

const WORKER_SRC = "/pdf.worker.min.mjs";
const MAX_CACHED_PAGES = 12;

type PdfJsModule = typeof import("pdfjs-dist");

let pdfJsPromise: Promise<PdfJsModule> | null = null;

export async function loadPdfJs(): Promise<PdfJsModule> {
  if (!pdfJsPromise) {
    pdfJsPromise = import("pdfjs-dist").then((mod) => {
      mod.GlobalWorkerOptions.workerSrc = WORKER_SRC;
      return mod;
    });
  }
  return pdfJsPromise;
}

export async function countPdfPagesWithPdfJs(
  file: File,
): Promise<number | null> {
  const objectUrl = URL.createObjectURL(file);
  let loadingTask: PDFDocumentLoadingTask | null = null;
  let doc: PDFDocumentProxy | null = null;
  try {
    const pdfjs = await loadPdfJs();
    loadingTask = pdfjs.getDocument({
      url: objectUrl,
      disableAutoFetch: true,
      disableStream: false,
    });
    doc = await loadingTask.promise;
    return doc.numPages > 0 ? doc.numPages : null;
  } catch {
    return null;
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

export class LazyPdfDocumentSession {
  readonly numPages: number;
  private loadingTask: PDFDocumentLoadingTask;
  private doc: PDFDocumentProxy;
  private objectUrl: string;
  private cache = new Map<string, HTMLCanvasElement>();
  private inFlight = new Map<string, Promise<HTMLCanvasElement>>();
  private disposed = false;

  private constructor(
    loadingTask: PDFDocumentLoadingTask,
    doc: PDFDocumentProxy,
    objectUrl: string,
  ) {
    this.loadingTask = loadingTask;
    this.doc = doc;
    this.objectUrl = objectUrl;
    this.numPages = doc.numPages;
  }

  static async open(file: File): Promise<LazyPdfDocumentSession> {
    const objectUrl = URL.createObjectURL(file);
    let loadingTask: PDFDocumentLoadingTask | null = null;
    try {
      const pdfjs = await loadPdfJs();
      loadingTask = pdfjs.getDocument({
        url: objectUrl,
        disableAutoFetch: true,
        disableStream: false,
      });
      const doc = await loadingTask.promise;
      return new LazyPdfDocumentSession(loadingTask, doc, objectUrl);
    } catch (err) {
      if (loadingTask) {
        void loadingTask.destroy().catch(() => undefined);
      }
      URL.revokeObjectURL(objectUrl);
      throw err;
    }
  }

  getCachedPage(
    pageNumber: number,
    targetW: number,
    targetH: number,
  ): HTMLCanvasElement | null {
    const key = `${pageNumber}@${targetW}x${targetH}`;
    const hit = this.cache.get(key);
    if (!hit) return null;
    // Refresh LRU order
    this.cache.delete(key);
    this.cache.set(key, hit);
    return hit;
  }

  async renderPage(
    pageNumber: number,
    targetW: number,
    targetH: number,
  ): Promise<HTMLCanvasElement> {
    if (this.disposed) {
      throw new Error("PDF session has been disposed.");
    }
    if (pageNumber < 1 || pageNumber > this.numPages) {
      throw new Error(`Page ${pageNumber} out of bounds (1..${this.numPages}).`);
    }

    const key = `${pageNumber}@${targetW}x${targetH}`;
    const cached = this.getCachedPage(pageNumber, targetW, targetH);
    if (cached) return cached;

    const existing = this.inFlight.get(key);
    if (existing) return existing;

    const task = this.renderPageInternal(pageNumber, targetW, targetH, key).finally(
      () => {
        this.inFlight.delete(key);
      },
    );
    this.inFlight.set(key, task);
    return task;
  }

  private async renderPageInternal(
    pageNumber: number,
    targetW: number,
    targetH: number,
    key: string,
  ): Promise<HTMLCanvasElement> {
    const page = await this.doc.getPage(pageNumber);
    try {
      if (this.disposed) {
        throw new Error("PDF session disposed mid-render.");
      }

      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(
        targetW / Math.max(1, baseViewport.width),
        targetH / Math.max(1, baseViewport.height),
      );
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));

      const ctx = canvas.getContext("2d");
      if (!ctx) {
        throw new Error("Cannot allocate 2D context for PDF page.");
      }

      ctx.fillStyle = "#FFFDF9";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvasContext: ctx,
        canvas,
        viewport,
      }).promise;

      if (this.disposed) {
        throw new Error("PDF session disposed after render.");
      }

      this.cache.set(key, canvas);
      while (this.cache.size > MAX_CACHED_PAGES) {
        const oldestKey = this.cache.keys().next().value;
        if (oldestKey === undefined) break;
        this.cache.delete(oldestKey);
      }

      return canvas;
    } finally {
      try {
        page.cleanup();
      } catch {
        // ignore cleanup errors
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cache.clear();
    this.inFlight.clear();
    void this.doc.cleanup().catch(() => undefined);
    void this.loadingTask.destroy().catch(() => undefined);
    URL.revokeObjectURL(this.objectUrl);
  }
}
