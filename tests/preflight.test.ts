import { describe, expect, it } from "vitest";
import { DEFAULT_PRICING_RULES } from "@/domain/pricing";
import {
  analyzeRgbaPagePixels,
  evaluatePreflight,
  formatCompactPageRange,
  type DocumentPreflightReport,
  type PdfPagePreflightMetric,
  type PreflightJobContext,
} from "@/domain/preflight";

function makeCanvasRgba(
  width: number,
  height: number,
  fillRects: Array<{
    x: number;
    y: number;
    w: number;
    h: number;
    r: number;
    g: number;
    b: number;
  }> = [],
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = 255;
    buf[i + 1] = 255;
    buf[i + 2] = 255;
    buf[i + 3] = 255;
  }

  for (const rect of fillRects) {
    const xEnd = Math.min(width, rect.x + rect.w);
    const yEnd = Math.min(height, rect.y + rect.h);
    for (let y = Math.max(0, rect.y); y < yEnd; y++) {
      for (let x = Math.max(0, rect.x); x < xEnd; x++) {
        const idx = (y * width + x) * 4;
        buf[idx] = rect.r;
        buf[idx + 1] = rect.g;
        buf[idx + 2] = rect.b;
        buf[idx + 3] = 255;
      }
    }
  }
  return buf;
}

function makeMetric(
  pageNumber: number,
  overrides: Partial<PdfPagePreflightMetric> = {},
): PdfPagePreflightMetric {
  return {
    pageNumber,
    widthPt: 595,
    heightPt: 842,
    orientation: "portrait",
    inkRatio: 0.12,
    colorRatio: 0,
    leftMarginInkRatio: 0,
    rightMarginInkRatio: 0,
    isBlank: false,
    hasColor: false,
    ...overrides,
  };
}

function makeBaseContext(
  overrides: Partial<PreflightJobContext> = {},
): PreflightJobContext {
  return {
    jobKind: "pdf",
    detectedPages: 5,
    pageRange: "all",
    copies: 1,
    colorMode: "bw",
    sides: "duplex",
    paperSize: "A4",
    coverType: "none",
    pagesPerSide: 1,
    finishing: "none",
    bindingGutter: false,
    customerNote: "",
    ...overrides,
  };
}

describe("formatCompactPageRange", () => {
  it("sorts, deduplicates, and compacts consecutive spans", () => {
    expect(formatCompactPageRange([10, 1, 2, 3, 5, 8, 9, 5])).toBe(
      "1-3, 5, 8-10",
    );
    expect(formatCompactPageRange([])).toBe("");
  });
});

describe("analyzeRgbaPagePixels", () => {
  it("detects blank pages, clean B&W pages, gutter encroachment, and chromatic color", () => {
    const w = 140;
    const h = 200;

    const blankMetric = analyzeRgbaPagePixels(
      makeCanvasRgba(w, h),
      w,
      h,
      595,
      842,
      1,
    );
    expect(blankMetric.isBlank).toBe(true);
    expect(blankMetric.hasColor).toBe(false);
    expect(blankMetric.leftMarginInkRatio).toBe(0);

    const cleanBwMetric = analyzeRgbaPagePixels(
      makeCanvasRgba(w, h, [{ x: 30, y: 30, w: 80, h: 120, r: 20, g: 20, b: 20 }]),
      w,
      h,
      595,
      842,
      2,
    );
    expect(cleanBwMetric.isBlank).toBe(false);
    expect(cleanBwMetric.hasColor).toBe(false);
    expect(cleanBwMetric.leftMarginInkRatio).toBe(0);

    const tightLeftMargin = analyzeRgbaPagePixels(
      makeCanvasRgba(w, h, [{ x: 2, y: 20, w: 6, h: 140, r: 15, g: 15, b: 15 }]),
      w,
      h,
      595,
      842,
      3,
    );
    expect(tightLeftMargin.leftMarginInkRatio).toBeGreaterThan(0.025);
    expect(tightLeftMargin.rightMarginInkRatio).toBe(0);

    const colorMetric = analyzeRgbaPagePixels(
      makeCanvasRgba(w, h, [{ x: 30, y: 30, w: 60, h: 60, r: 210, g: 30, b: 30 }]),
      w,
      h,
      842,
      595,
      4,
    );
    expect(colorMetric.hasColor).toBe(true);
    expect(colorMetric.orientation).toBe("landscape");
  });
});

describe("evaluatePreflight", () => {
  it("flags blank pages with 1-tap range removal and clears once removed", () => {
    const report: DocumentPreflightReport = {
      kind: "pdf",
      totalPages: 5,
      scannedPages: 5,
      pages: [
        makeMetric(1),
        makeMetric(2),
        makeMetric(3, { isBlank: true, inkRatio: 0 }),
        makeMetric(4),
        makeMetric(5),
      ],
    };

    const initial = evaluatePreflight(
      report,
      makeBaseContext(),
      DEFAULT_PRICING_RULES,
    );
    const blankSuggestion = initial.suggestions.find(
      (s) => s.id === "blank-pages",
    );
    expect(blankSuggestion).toBeDefined();
    expect(blankSuggestion?.actions[0]).toEqual({
      label: "Bỏ 1 trang trắng",
      patch: { pageRange: "1-2, 4-5", showAdvanced: true },
    });

    const afterFix = evaluatePreflight(
      report,
      makeBaseContext({ pageRange: "1-2, 4-5" }),
      DEFAULT_PRICING_RULES,
    );
    expect(
      afterFix.suggestions.find((s) => s.id === "blank-pages"),
    ).toBeUndefined();
  });

  it("ignores binding-margin for small files (<10 sheets) or staple finishing, and warns only on thick bound books unless bindingGutter is enabled", () => {
    // 4 pages duplex = 2 physical sheets (small file): NEVER warn even with tight margin
    const smallBookReport: DocumentPreflightReport = {
      kind: "pdf",
      totalPages: 4,
      scannedPages: 4,
      pages: [
        makeMetric(1, { leftMarginInkRatio: 0.08 }),
        makeMetric(2, { rightMarginInkRatio: 0.08 }),
        makeMetric(3, { leftMarginInkRatio: 0 }),
        makeMetric(4, { rightMarginInkRatio: 0 }),
      ],
    };
    const smallEval = evaluatePreflight(
      smallBookReport,
      makeBaseContext({
        detectedPages: 4,
        sides: "duplex",
        finishing: "spiral_bind",
      }),
      DEFAULT_PRICING_RULES,
    );
    expect(smallEval.suggestions.find((s) => s.id === "binding-margin")).toBeUndefined();

    // 4 pages duplex with tape_bind -> 2 sheets (<5) -> tip to switch to staple
    const thinTapeEval = evaluatePreflight(
      smallBookReport,
      makeBaseContext({
        detectedPages: 4,
        sides: "duplex",
        finishing: "tape_bind",
      }),
      DEFAULT_PRICING_RULES,
    );
    const thinTip = thinTapeEval.suggestions.find(
      (s) => s.id === "thin-file-tape-bind",
    );
    expect(thinTip).toBeDefined();
    expect(thinTip?.actions[0].patch).toEqual({
      finishing: "staple",
      bindingGutter: false,
    });

    // 20 pages duplex = 10 physical sheets (thick book)
    const thickReport: DocumentPreflightReport = {
      kind: "pdf",
      totalPages: 20,
      scannedPages: 20,
      pages: Array.from({ length: 20 }, (_, i) =>
        makeMetric(i + 1, {
          leftMarginInkRatio: i === 0 ? 0.08 : 0,
          rightMarginInkRatio: i === 1 ? 0.08 : 0,
        }),
      ),
    };

    // Staple on thick file -> NO binding-margin warning
    const stapleThickEval = evaluatePreflight(
      thickReport,
      makeBaseContext({
        detectedPages: 20,
        sides: "duplex",
        finishing: "staple",
      }),
      DEFAULT_PRICING_RULES,
    );
    expect(
      stapleThickEval.suggestions.find((s) => s.id === "binding-margin"),
    ).toBeUndefined();

    // Spiral bind on thick file -> warns and offers 1-tap bindingGutter activation
    const spiralThickEval = evaluatePreflight(
      thickReport,
      makeBaseContext({
        detectedPages: 20,
        sides: "duplex",
        finishing: "spiral_bind",
      }),
      DEFAULT_PRICING_RULES,
    );
    const bindingTip = spiralThickEval.suggestions.find(
      (s) => s.id === "binding-margin",
    );
    expect(bindingTip).toBeDefined();
    expect(bindingTip?.actions[0].patch).toEqual({ bindingGutter: true });

    // Duplex vs simplex awareness on page 2 right edge when bindingGutter is off
    const simplexThickEval = evaluatePreflight(
      {
        kind: "pdf",
        totalPages: 12,
        scannedPages: 12,
        pages: Array.from({ length: 12 }, (_, i) =>
          makeMetric(i + 1, {
            leftMarginInkRatio: 0,
            rightMarginInkRatio: i === 1 ? 0.08 : 0,
          }),
        ),
      },
      makeBaseContext({
        detectedPages: 12,
        sides: "simplex",
        finishing: "spiral_bind",
      }),
      DEFAULT_PRICING_RULES,
    );
    expect(
      simplexThickEval.suggestions.find((s) => s.id === "binding-margin"),
    ).toBeUndefined();

    // Once bindingGutter is enabled, warning disappears
    const enabledEval = evaluatePreflight(
      thickReport,
      makeBaseContext({
        detectedPages: 20,
        sides: "duplex",
        finishing: "spiral_bind",
        bindingGutter: true,
      }),
      DEFAULT_PRICING_RULES,
    );
    expect(
      enabledEval.suggestions.find((s) => s.id === "binding-margin"),
    ).toBeUndefined();
  });

  it("suggests 2-up printing with VND savings for landscape slide decks (.pptx & PDF)", () => {
    const pptxReport: DocumentPreflightReport = {
      kind: "office",
      ext: ".pptx",
      pageCount: 20,
      isSlideDeck: true,
      orientation: "landscape",
      unitLabel: "slide",
    };

    const eval1Up = evaluatePreflight(
      pptxReport,
      makeBaseContext({
        jobKind: "office",
        detectedPages: 20,
        sides: "duplex",
        pagesPerSide: 1,
      }),
      DEFAULT_PRICING_RULES,
    );
    const slideTip = eval1Up.suggestions.find((s) => s.id === "slide-2up");
    expect(slideTip).toBeDefined();
    expect(slideTip?.actions[0].patch).toEqual({ pagesPerSide: 2 });

    const eval2Up = evaluatePreflight(
      pptxReport,
      makeBaseContext({
        jobKind: "office",
        detectedPages: 20,
        sides: "duplex",
        pagesPerSide: 2,
      }),
      DEFAULT_PRICING_RULES,
    );
    expect(eval2Up.suggestions).toHaveLength(0);
  });

  it("suggests B&W savings only when customer chose color mode and few pages have color", () => {
    const report: DocumentPreflightReport = {
      kind: "pdf",
      totalPages: 10,
      scannedPages: 10,
      pages: Array.from({ length: 10 }, (_, idx) =>
        makeMetric(idx + 1, {
          hasColor: idx === 0 || idx === 4,
          colorRatio: idx === 0 || idx === 4 ? 0.05 : 0,
        }),
      ),
    };

    const bwEval = evaluatePreflight(
      report,
      makeBaseContext({ detectedPages: 10, colorMode: "bw" }),
      DEFAULT_PRICING_RULES,
    );
    expect(bwEval.suggestions.find((s) => s.id === "color-saving")).toBeUndefined();

    const colorEval = evaluatePreflight(
      report,
      makeBaseContext({ detectedPages: 10, colorMode: "color" }),
      DEFAULT_PRICING_RULES,
    );
    const colorTip = colorEval.suggestions.find(
      (s) => s.id === "color-saving",
    );
    expect(colorTip).toBeDefined();
    expect(colorTip?.actions).toHaveLength(2);
    expect(colorTip?.actions[0].patch).toEqual({ colorMode: "bw" });
    expect(colorTip?.actions[1].patch.customerNote).toContain("1, 5");
  });
});
