import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRICING_RULES,
  calculateOrderQuote,
  calculatePrintJobPrice,
  parsePageRange,
  resolvePageRangePages,
  roundVnd,
} from "@/domain/pricing";
import type { PrintJobSpec } from "@/domain/types";

function makePdfJob(overrides: Partial<PrintJobSpec> = {}): PrintJobSpec {
  return {
    jobKind: "pdf",
    detectedPages: 10,
    copies: 1,
    colorMode: "bw",
    sides: "duplex",
    paperSize: "A4",
    coverType: "none",
    pageRange: "all",
    pagesPerSide: 1,
    finishing: "none",
    ...overrides,
  };
}

describe("parsePageRange", () => {
  it("supports all/empty and deduplicates overlapping spans", () => {
    expect(parsePageRange("all", 25)).toEqual({ valid: true, pageCount: 25 });
    expect(parsePageRange(" ALL ", 25)).toEqual({ valid: true, pageCount: 25 });
    expect(parsePageRange("", 25)).toEqual({ valid: true, pageCount: 25 });
    expect(parsePageRange("1-5, 3-7, 10", 25)).toEqual({
      valid: true,
      pageCount: 8,
    });
  });

  it("rejects out-of-bounds, reversed, and malformed ranges", () => {
    expect(parsePageRange("0", 10).valid).toBe(false);
    expect(parsePageRange("10-5", 20).valid).toBe(false);
    expect(parsePageRange("1-999", 20).valid).toBe(false);
    expect(parsePageRange("abc", 20).valid).toBe(false);
    expect(parsePageRange("1-", 20).valid).toBe(false);
    expect(parsePageRange("all", 0).valid).toBe(false);
  });

  it("resolvePageRangePages returns sorted deduplicated page numbers and falls back cleanly", () => {
    expect(resolvePageRangePages("all", 4)).toEqual([1, 2, 3, 4]);
    expect(resolvePageRangePages("5, 1-3, 2", 6)).toEqual([1, 2, 3, 5]);
    expect(resolvePageRangePages("1-99", 5)).toEqual([1, 2, 3, 4, 5]);
    expect(resolvePageRangePages("invalid", 3)).toEqual([1, 2, 3]);
    expect(resolvePageRangePages("all", 0)).toEqual([]);
  });
});

describe("calculatePrintJobPrice", () => {
  it("calculates duplex odd-page math accurately (11 pages = 5 duplex + 1 simplex)", () => {
    const quote = calculatePrintJobPrice(
      makePdfJob({ detectedPages: 11, sides: "duplex" }),
      DEFAULT_PRICING_RULES,
    );
    expect(quote.selectedPages).toBe(11);
    expect(quote.logicalSidesPerCopy).toBe(11);
    expect(quote.duplexSheetsPerCopy).toBe(5);
    expect(quote.simplexSheetsPerCopy).toBe(1);
    expect(quote.physicalSheetsPerCopy).toBe(6);
    // Tier 1-19 sheets: 5 * 600 + 1 * 500 = 3500
    expect(quote.printingCostPerCopyVnd).toBe(3500);
    expect(quote.jobPriceVnd).toBe(3500);
    expect(quote.isEstimate).toBe(false);
  });

  it("applies 2-up pagesPerSide before duplex sheet calculation", () => {
    const quote = calculatePrintJobPrice(
      makePdfJob({ detectedPages: 10, pagesPerSide: 2, sides: "duplex" }),
      DEFAULT_PRICING_RULES,
    );
    expect(quote.logicalSidesPerCopy).toBe(5);
    expect(quote.duplexSheetsPerCopy).toBe(2);
    expect(quote.simplexSheetsPerCopy).toBe(1);
    expect(quote.physicalSheetsPerCopy).toBe(3);
    // 2 * 600 + 1 * 500 = 1700
    expect(quote.jobPriceVnd).toBe(1700);
  });

  it("applies volume discount tiers including copies multiplier", () => {
    // 19 sheets -> tier 1 (simplex 500)
    const tier1 = calculatePrintJobPrice(
      makePdfJob({ detectedPages: 19, sides: "simplex", copies: 1 }),
      DEFAULT_PRICING_RULES,
    );
    expect(tier1.appliedTierMinSheets).toBe(1);
    expect(tier1.jobPriceVnd).toBe(19 * 500);

    // 20 sheets -> tier 20 (simplex 400)
    const tier20 = calculatePrintJobPrice(
      makePdfJob({ detectedPages: 20, sides: "simplex", copies: 1 }),
      DEFAULT_PRICING_RULES,
    );
    expect(tier20.appliedTierMinSheets).toBe(20);
    expect(tier20.jobPriceVnd).toBe(20 * 400);

    // 50 pages * 2 copies = 100 sheets -> tier 100 (simplex 350)
    const tier100 = calculatePrintJobPrice(
      makePdfJob({ detectedPages: 50, sides: "simplex", copies: 2 }),
      DEFAULT_PRICING_RULES,
    );
    expect(tier100.totalSheets).toBe(100);
    expect(tier100.appliedTierMinSheets).toBe(100);
    expect(tier100.jobPriceVnd).toBe(50 * 350 * 2);
  });

  it("multiplies cover and finishing fees by copies", () => {
    const quote = calculatePrintJobPrice(
      makePdfJob({
        detectedPages: 10,
        sides: "duplex", // 5 duplex sheets -> 5 * 600 = 3000
        coverType: "clear_plastic", // +3000
        finishing: "spiral_bind", // +15000
        copies: 2,
      }),
      DEFAULT_PRICING_RULES,
    );
    expect(quote.jobPriceVnd).toBe((3000 + 3000 + 15000) * 2);
  });

  it("marks office, null-page, and color jobs as estimates", () => {
    const docxNoPages = calculatePrintJobPrice(
      makePdfJob({
        jobKind: "office",
        detectedPages: null,
        finishing: "staple",
        copies: 2,
      }),
      DEFAULT_PRICING_RULES,
    );
    expect(docxNoPages.isEstimate).toBe(true);
    expect(docxNoPages.selectedPages).toBeNull();
    expect(docxNoPages.jobPriceVnd).toBe(2000);

    const colorPdf = calculatePrintJobPrice(
      makePdfJob({ colorMode: "color", detectedPages: 2, sides: "simplex" }),
      DEFAULT_PRICING_RULES,
    );
    expect(colorPdf.isEstimate).toBe(true);
    expect(colorPdf.jobPriceVnd).toBe(4000);
  });
});

describe("roundVnd & calculateOrderQuote", () => {
  it("rounds to nearest 1000 or 500 with minimum order floor", () => {
    expect(roundVnd(0, 1000, 1000)).toBe(0);
    expect(roundVnd(400, 1000, 1000)).toBe(1000);
    expect(roundVnd(1499, 1000, 1000)).toBe(1000);
    expect(roundVnd(1500, 1000, 1000)).toBe(2000);
    expect(roundVnd(1700, 500, 1000)).toBe(1500);
    expect(roundVnd(1750, 500, 1000)).toBe(2000);
  });

  it("evaluates deposit threshold boundary cleanly", () => {
    // 140 simplex sheets -> tier 100 (350đ/sheet) = 49,000 -> below 50,000 threshold
    const below = calculateOrderQuote(
      [makePdfJob({ detectedPages: 140, sides: "simplex" })],
      DEFAULT_PRICING_RULES,
      { roundingUnitVnd: 1000, depositThresholdVnd: 50000 },
    );
    expect(below.estimatedPriceVnd).toBe(49000);
    expect(below.requiresDeposit).toBe(false);

    // 100 simplex sheets * 350 = 35,000 + spiral_bind 15,000 = 50,000 -> requires deposit
    const atThreshold = calculateOrderQuote(
      [
        makePdfJob({
          detectedPages: 100,
          sides: "simplex",
          finishing: "spiral_bind",
        }),
      ],
      DEFAULT_PRICING_RULES,
      { roundingUnitVnd: 1000, depositThresholdVnd: 50000 },
    );
    expect(atThreshold.estimatedPriceVnd).toBe(50000);
    expect(atThreshold.requiresDeposit).toBe(true);
  });
});
