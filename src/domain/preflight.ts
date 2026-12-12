import {
  calculatePrintJobPrice,
  formatVnd,
  resolvePageRangePages,
  type PricingRulesConfig,
} from "./pricing";
import type {
  ColorMode,
  CoverType,
  FinishingType,
  PagesPerSide,
  PaperSize,
  PrintJobKind,
  SidesMode,
} from "./types";

export interface PdfPagePreflightMetric {
  pageNumber: number;
  widthPt: number;
  heightPt: number;
  orientation: "portrait" | "landscape" | "square";
  inkRatio: number;
  colorRatio: number;
  leftMarginInkRatio: number;
  rightMarginInkRatio: number;
  isBlank: boolean;
  hasColor: boolean;
}

export type DocumentPreflightReport =
  | {
      kind: "pdf";
      totalPages: number;
      scannedPages: number;
      pages: PdfPagePreflightMetric[];
    }
  | {
      kind: "office";
      ext: ".docx" | ".pptx" | ".xlsx" | "other";
      pageCount: number | null;
      isSlideDeck: boolean;
      orientation: "portrait" | "landscape" | "unknown";
      unitLabel: "trang" | "slide";
    };

export interface PreflightJobContext {
  jobKind: PrintJobKind;
  detectedPages: number | null;
  pageRange: string;
  copies: number;
  colorMode: ColorMode;
  sides: SidesMode;
  paperSize: PaperSize;
  coverType: CoverType;
  pagesPerSide: PagesPerSide;
  finishing: FinishingType;
  bindingGutter: boolean;
  customerNote: string;
}

export interface PreflightActionPatch {
  colorMode: ColorMode;
  pagesPerSide: PagesPerSide;
  finishing: FinishingType;
  bindingGutter: boolean;
  pageRange: string;
  customerNote: string;
  showAdvanced: boolean;
}

export interface PreflightSuggestion {
  id: string;
  severity: "warning" | "tip";
  message: string;
  actions: Array<{
    label: string;
    patch: Partial<PreflightActionPatch>;
  }>;
}

export interface PreflightEvaluation {
  summaryText: string;
  suggestions: PreflightSuggestion[];
}

const BLANK_INK_THRESHOLD = 0.0015;
const COLOR_RATIO_THRESHOLD = 0.008;
const BINDING_MARGIN_INK_THRESHOLD = 0.025;
export const MIN_SHEETS_FOR_BINDING_GUTTER = 10;
export const MIN_SHEETS_FOR_TAPE_BIND = 5;

function computePhysicalSheetsPerCopy(
  selectedPageCount: number,
  pagesPerSide: PagesPerSide,
  sides: SidesMode,
): number {
  if (selectedPageCount <= 0) return 0;
  const logicalSides = Math.ceil(selectedPageCount / Math.max(1, pagesPerSide));
  return sides === "duplex" ? Math.ceil(logicalSides / 2) : logicalSides;
}

/**
 * Classifies rendered RGBA pixel data of a single page for blankness,
 * chromatic ink coverage, and binding-edge text/graphic encroachment.
 */
export function analyzeRgbaPagePixels(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  widthPt: number,
  heightPt: number,
  pageNumber: number,
): PdfPagePreflightMetric {
  const safeW = Math.max(1, Math.floor(width));
  const safeH = Math.max(1, Math.floor(height));
  const xStart = safeW > 2 ? 1 : 0;
  const xEnd = safeW > 2 ? safeW - 1 : safeW;
  const yStart = safeH > 2 ? 1 : 0;
  const yEnd = safeH > 2 ? safeH - 1 : safeH;

  const gutterPx = Math.max(3, Math.round(safeW * 0.057));
  const topSkipPx = Math.max(2, Math.round(safeH * 0.04));
  const marginYStart = Math.max(yStart, topSkipPx);
  const marginYEnd = Math.min(yEnd, Math.max(marginYStart, safeH - topSkipPx));
  const leftMarginEnd = Math.min(xEnd, xStart + gutterPx);
  const rightMarginStart = Math.max(xStart, safeW - gutterPx);

  let totalPixels = 0;
  let inkPixels = 0;
  let colorPixels = 0;
  let leftMarginTotal = 0;
  let leftMarginInk = 0;
  let rightMarginTotal = 0;
  let rightMarginInk = 0;

  for (let y = yStart; y < yEnd; y++) {
    const inMarginY = y >= marginYStart && y < marginYEnd;
    for (let x = xStart; x < xEnd; x++) {
      const idx = (y * safeW + x) * 4;
      if (idx + 3 >= rgba.length) break;

      const a = rgba[idx + 3];
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];

      const rEff =
        a === 255 ? r : Math.round((r * a + 255 * (255 - a)) / 255);
      const gEff =
        a === 255 ? g : Math.round((g * a + 255 * (255 - a)) / 255);
      const bEff =
        a === 255 ? b : Math.round((b * a + 255 * (255 - a)) / 255);

      const minC = Math.min(rEff, gEff, bEff);
      const maxC = Math.max(rEff, gEff, bEff);
      const hasInk = minC < 235;
      const isChromatic = maxC - minC >= 32 && maxC >= 45 && minC <= 230;

      totalPixels++;
      if (hasInk) inkPixels++;
      if (isChromatic) colorPixels++;

      if (inMarginY) {
        if (x < leftMarginEnd) {
          leftMarginTotal++;
          if (hasInk) leftMarginInk++;
        }
        if (x >= rightMarginStart) {
          rightMarginTotal++;
          if (hasInk) rightMarginInk++;
        }
      }
    }
  }

  const inkRatio = totalPixels > 0 ? inkPixels / totalPixels : 0;
  const colorRatio = totalPixels > 0 ? colorPixels / totalPixels : 0;
  const leftMarginInkRatio =
    leftMarginTotal > 0 ? leftMarginInk / leftMarginTotal : 0;
  const rightMarginInkRatio =
    rightMarginTotal > 0 ? rightMarginInk / rightMarginTotal : 0;

  const orientation: PdfPagePreflightMetric["orientation"] =
    widthPt > heightPt * 1.05
      ? "landscape"
      : heightPt > widthPt * 1.05
        ? "portrait"
        : "square";

  return {
    pageNumber,
    widthPt,
    heightPt,
    orientation,
    inkRatio,
    colorRatio,
    leftMarginInkRatio,
    rightMarginInkRatio,
    isBlank: inkRatio < BLANK_INK_THRESHOLD,
    hasColor: colorRatio >= COLOR_RATIO_THRESHOLD,
  };
}

/**
 * Formats an array of 1-based page numbers into a deduplicated, sorted,
 * compact range string such as "1-3, 5, 8-10".
 */
export function formatCompactPageRange(pages: number[]): string {
  const sorted = Array.from(
    new Set(pages.filter((p) => Number.isInteger(p) && p >= 1)),
  ).sort((a, b) => a - b);

  if (sorted.length === 0) return "";

  const ranges: string[] = [];
  let start = sorted[0];
  let end = sorted[0];

  for (let i = 1; i < sorted.length; i++) {
    const p = sorted[i];
    if (p === end + 1) {
      end = p;
    } else {
      ranges.push(start === end ? `${start}` : `${start}-${end}`);
      start = p;
      end = p;
    }
  }
  ranges.push(start === end ? `${start}` : `${start}-${end}`);
  return ranges.join(", ");
}

/**
 * Appends a short note to customerNote without duplicating existing instructions
 * and respects the 500-char limit enforced by order validation.
 */
export function appendCustomerNote(existing: string, addition: string): string {
  const trimmedExisting = existing.trim();
  const trimmedAddition = addition.trim();
  if (!trimmedAddition) return trimmedExisting.slice(0, 500);
  if (!trimmedExisting) return trimmedAddition.slice(0, 500);
  if (trimmedExisting.toLowerCase().includes(trimmedAddition.toLowerCase())) {
    return trimmedExisting.slice(0, 500);
  }
  return `${trimmedExisting}; ${trimmedAddition}`.slice(0, 500);
}

function formatPagePreviewList(pages: number[], maxItems = 5): string {
  const shown = pages.slice(0, maxItems);
  const suffix = pages.length > maxItems ? `, +${pages.length - maxItems} trang nữa` : "";
  return `${shown.join(", ")}${suffix}`;
}

export function evaluatePreflight(
  report: DocumentPreflightReport,
  context: PreflightJobContext,
  pricingRules: PricingRulesConfig,
): PreflightEvaluation {
  const suggestions: PreflightSuggestion[] = [];

  if (report.kind === "office") {
    const selectedPages =
      context.detectedPages && context.detectedPages > 0
        ? resolvePageRangePages(context.pageRange, context.detectedPages)
        : [];
    const effectiveCount =
      selectedPages.length > 0 ? selectedPages.length : report.pageCount;
    const physicalSheets = effectiveCount
      ? computePhysicalSheetsPerCopy(
          effectiveCount,
          context.pagesPerSide,
          context.sides,
        )
      : 0;

    const summaryText = report.isSlideDeck
      ? effectiveCount
        ? `Tệp trình chiếu · ${effectiveCount} slide${
            report.orientation === "landscape" ? " ngang" : ""
          }`
        : "Tệp trình chiếu PowerPoint"
      : report.pageCount
        ? `Tài liệu Word · ~${report.pageCount} trang theo tệp gốc`
        : "Tài liệu Office · Quầy xác nhận phân trang";

    if (
      context.finishing === "tape_bind" &&
      physicalSheets > 0 &&
      physicalSheets < MIN_SHEETS_FOR_TAPE_BIND
    ) {
      suggestions.push({
        id: "thin-file-tape-bind",
        severity: "tip",
        message: `Tệp mỏng (${physicalSheets} tờ) thường không dán băng keo gáy — Bấm kim góc sẽ gọn và tiết kiệm hơn.`,
        actions: [
          {
            label: "Đổi sang Bấm kim",
            patch: { finishing: "staple", bindingGutter: false },
          },
        ],
      });
    }

    if (report.isSlideDeck && (effectiveCount ?? 0) >= 4 && context.pagesPerSide === 1) {
      let savings = 0;
      if (effectiveCount && effectiveCount > 0) {
        try {
          const baseQuote = calculatePrintJobPrice(
            {
              jobKind: context.jobKind,
              detectedPages: context.detectedPages ?? effectiveCount,
              copies: context.copies,
              colorMode: context.colorMode,
              sides: context.sides,
              paperSize: context.paperSize,
              coverType: context.coverType,
              pageRange: context.pageRange,
              pagesPerSide: 1,
              finishing: context.finishing,
            },
            pricingRules,
          );
          const twoUpQuote = calculatePrintJobPrice(
            {
              jobKind: context.jobKind,
              detectedPages: context.detectedPages ?? effectiveCount,
              copies: context.copies,
              colorMode: context.colorMode,
              sides: context.sides,
              paperSize: context.paperSize,
              coverType: context.coverType,
              pageRange: context.pageRange,
              pagesPerSide: 2,
              finishing: context.finishing,
            },
            pricingRules,
          );
          savings = Math.max(0, baseQuote.jobPriceVnd - twoUpQuote.jobPriceVnd);
        } catch {
          savings = 0;
        }
      }

      suggestions.push({
        id: "slide-2up",
        severity: "tip",
        message: `Định dạng slide ngang (${effectiveCount} slide) — gộp 2 trang/mặt giúp tiết kiệm ${
          savings > 0 ? formatVnd(savings) : "nửa số tờ giấy"
        }.`,
        actions: [
          {
            label: "Gộp 2 trang/mặt",
            patch: { pagesPerSide: 2 },
          },
        ],
      });
    }

    return { summaryText, suggestions };
  }

  // PDF evaluation
  const totalPages = Math.max(1, report.totalPages);
  const allSelectedPages = resolvePageRangePages(context.pageRange, totalPages);
  const selectedSet = new Set(allSelectedPages);
  const selectedScanned = report.pages.filter((p) =>
    selectedSet.has(p.pageNumber),
  );

  const portraitCount = selectedScanned.filter(
    (p) => p.orientation === "portrait",
  ).length;
  const landscapeCount = selectedScanned.filter(
    (p) => p.orientation === "landscape",
  ).length;
  const coloredSelected = selectedScanned.filter((p) => p.hasColor);
  const blankSelected = selectedScanned.filter((p) => p.isBlank);
  const physicalSheets = computePhysicalSheetsPerCopy(
    allSelectedPages.length,
    context.pagesPerSide,
    context.sides,
  );

  const scanScopeLabel =
    report.scannedPages < report.totalPages
      ? `Đã kiểm tra ${report.scannedPages}/${report.totalPages} trang đầu`
      : `Đã kiểm tra ${report.totalPages} trang`;

  const orientationLabel =
    landscapeCount > 0 && portraitCount > 0
      ? `${portraitCount} dọc · ${landscapeCount} ngang`
      : landscapeCount > 0
        ? "Khổ ngang"
        : "Khổ dọc";

  const colorLabel =
    coloredSelected.length > 0
      ? `${coloredSelected.length} trang có màu`
      : "100% đen trắng";

  const summaryText = `${scanScopeLabel} · ${orientationLabel} · ${colorLabel}`;

  // 1. Blank pages suggestion
  if (
    blankSelected.length > 0 &&
    blankSelected.length < allSelectedPages.length
  ) {
    const blankSet = new Set(blankSelected.map((p) => p.pageNumber));
    const keepPages = allSelectedPages.filter((p) => !blankSet.has(p));
    const nextRange = formatCompactPageRange(keepPages);
    const previewBlank = formatPagePreviewList(
      blankSelected.map((p) => p.pageNumber),
      4,
    );

    const actions: PreflightSuggestion["actions"] = [];
    if (nextRange.length > 0 && nextRange.length <= 120) {
      actions.push({
        label: `Bỏ ${blankSelected.length} trang trắng`,
        patch: { pageRange: nextRange, showAdvanced: true },
      });
    }

    suggestions.push({
      id: "blank-pages",
      severity: "warning",
      message: `Phát hiện ${blankSelected.length} trang gần như trắng (trang ${previewBlank}).`,
      actions,
    });
  }

  // 2. Thin file warning when tape binding is selected (< 5 sheets)
  if (
    context.finishing === "tape_bind" &&
    physicalSheets > 0 &&
    physicalSheets < MIN_SHEETS_FOR_TAPE_BIND
  ) {
    suggestions.push({
      id: "thin-file-tape-bind",
      severity: "tip",
      message: `Tệp mỏng (${physicalSheets} tờ) thường không dán băng keo gáy — Bấm kim góc sẽ gọn và tiết kiệm hơn.`,
      actions: [
        {
          label: "Đổi sang Bấm kim",
          patch: { finishing: "staple", bindingGutter: false },
        },
      ],
    });
  }

  // 3. Binding gutter suggestion (only for bound thick books >= 10 sheets, never for staple/small files)
  const needsBookBinding =
    context.finishing === "tape_bind" || context.finishing === "spiral_bind";
  if (
    needsBookBinding &&
    !context.bindingGutter &&
    context.pagesPerSide === 1 &&
    physicalSheets >= MIN_SHEETS_FOR_BINDING_GUTTER
  ) {
    const metricByPage = new Map<number, PdfPagePreflightMetric>(
      selectedScanned.map((p) => [p.pageNumber, p]),
    );
    const riskyPages: number[] = [];

    for (let idx = 0; idx < allSelectedPages.length; idx++) {
      const pageNum = allSelectedPages[idx];
      const metric = metricByPage.get(pageNum);
      if (!metric) continue;

      const isBackFace = context.sides === "duplex" && idx % 2 === 1;
      const marginInk = isBackFace
        ? metric.rightMarginInkRatio
        : metric.leftMarginInkRatio;

      if (marginInk >= BINDING_MARGIN_INK_THRESHOLD) {
        riskyPages.push(pageNum);
      }
    }

    if (riskyPages.length > 0) {
      suggestions.push({
        id: "binding-margin",
        severity: "warning",
        message: `Cuốn dày (${physicalSheets} tờ) đóng gáy có nội dung sát mép ở trang ${formatPagePreviewList(
          riskyPages,
        )} (<12mm). Bật "Chừa lề đóng cuốn" để hệ thống tự thu nhỏ và đẩy lề tránh mất chữ.`,
        actions: [
          {
            label: "Bật Chừa lề đóng cuốn",
            patch: { bindingGutter: true },
          },
        ],
      });
    }
  }

  // 3. Landscape slide 2-up or mixed portrait/landscape orientation
  if (
    landscapeCount > 0 &&
    portraitCount === 0 &&
    allSelectedPages.length >= 4 &&
    context.pagesPerSide === 1
  ) {
    let savings = 0;
    try {
      const baseQuote = calculatePrintJobPrice(
        {
          jobKind: context.jobKind,
          detectedPages: report.totalPages,
          copies: context.copies,
          colorMode: context.colorMode,
          sides: context.sides,
          paperSize: context.paperSize,
          coverType: context.coverType,
          pageRange: context.pageRange,
          pagesPerSide: 1,
          finishing: context.finishing,
        },
        pricingRules,
      );
      const twoUpQuote = calculatePrintJobPrice(
        {
          jobKind: context.jobKind,
          detectedPages: report.totalPages,
          copies: context.copies,
          colorMode: context.colorMode,
          sides: context.sides,
          paperSize: context.paperSize,
          coverType: context.coverType,
          pageRange: context.pageRange,
          pagesPerSide: 2,
          finishing: context.finishing,
        },
        pricingRules,
      );
      savings = Math.max(0, baseQuote.jobPriceVnd - twoUpQuote.jobPriceVnd);
    } catch {
      savings = 0;
    }

    suggestions.push({
      id: "slide-2up",
      severity: "tip",
      message: `Tệp khổ ngang (${allSelectedPages.length} trang) — gộp 2 trang/mặt giúp tiết kiệm ${
        savings > 0 ? formatVnd(savings) : "nửa số tờ giấy"
      }.`,
      actions: [
        {
          label: "Gộp 2 trang/mặt",
          patch: { pagesPerSide: 2 },
        },
      ],
    });
  } else if (portraitCount > 0 && landscapeCount > 0) {
    const noteText = "Lưu ý tệp có trang ngang xen kẽ";
    const alreadyNoted = context.customerNote
      .toLowerCase()
      .includes(noteText.toLowerCase());
    suggestions.push({
      id: "mixed-orientation",
      severity: "tip",
      message: `Tài liệu có lẫn ${portraitCount} trang dọc và ${landscapeCount} trang ngang.`,
      actions: alreadyNoted
        ? []
        : [
            {
              label: "Ghi chú lưu ý xoay trang",
              patch: {
                customerNote: appendCustomerNote(
                  context.customerNote,
                  noteText,
                ),
                showAdvanced: true,
              },
            },
          ],
    });
  }

  // 4. Color cost saving check when customer chose "color"
  if (context.colorMode === "color" && selectedScanned.length > 0) {
    let bwSavings = 0;
    try {
      const colorQuote = calculatePrintJobPrice(
        {
          jobKind: context.jobKind,
          detectedPages: report.totalPages,
          copies: context.copies,
          colorMode: "color",
          sides: context.sides,
          paperSize: context.paperSize,
          coverType: context.coverType,
          pageRange: context.pageRange,
          pagesPerSide: context.pagesPerSide,
          finishing: context.finishing,
        },
        pricingRules,
      );
      const bwQuote = calculatePrintJobPrice(
        {
          jobKind: context.jobKind,
          detectedPages: report.totalPages,
          copies: context.copies,
          colorMode: "bw",
          sides: context.sides,
          paperSize: context.paperSize,
          coverType: context.coverType,
          pageRange: context.pageRange,
          pagesPerSide: context.pagesPerSide,
          finishing: context.finishing,
        },
        pricingRules,
      );
      bwSavings = Math.max(0, colorQuote.jobPriceVnd - bwQuote.jobPriceVnd);
    } catch {
      bwSavings = 0;
    }

    if (coloredSelected.length === 0) {
      suggestions.push({
        id: "color-saving",
        severity: "tip",
        message: `Không thấy nội dung màu trong ${selectedScanned.length} trang đã quét — chuyển sang Đen trắng giúp tiết kiệm ${
          bwSavings > 0 ? formatVnd(bwSavings) : "đáng kể chi phí"
        }.`,
        actions: [
          {
            label: "Chuyển sang Đen trắng",
            patch: { colorMode: "bw" },
          },
        ],
      });
    } else if (
      selectedScanned.length >= 4 &&
      coloredSelected.length / selectedScanned.length <= 0.3
    ) {
      const colorPageNums = coloredSelected.map((p) => p.pageNumber);
      const colorShort = formatCompactPageRange(colorPageNums);
      const noteText = `Chỉ in màu trang ${colorShort}; còn lại in đen trắng`;
      const alreadyNoted = context.customerNote
        .toLowerCase()
        .includes(noteText.toLowerCase());

      const actions: PreflightSuggestion["actions"] = [
        {
          label: "Chuyển sang Đen trắng",
          patch: { colorMode: "bw" },
        },
      ];
      if (colorPageNums.length <= 8 && !alreadyNoted) {
        actions.push({
          label: `Nhắn quầy chỉ in màu trang ${colorShort}`,
          patch: {
            customerNote: appendCustomerNote(context.customerNote, noteText),
            showAdvanced: true,
          },
        });
      }

      suggestions.push({
        id: "color-saving",
        severity: "tip",
        message: `Chỉ có ${coloredSelected.length}/${selectedScanned.length} trang thực sự có màu (${formatPagePreviewList(
          colorPageNums,
        )}). In đen trắng cả tệp tiết kiệm tới ${
          bwSavings > 0 ? formatVnd(bwSavings) : "chi phí"
        }.`,
        actions,
      });
    }
  }

  return { summaryText, suggestions };
}
