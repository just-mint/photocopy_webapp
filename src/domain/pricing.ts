import { z } from "zod";
import type {
  ColorMode,
  CoverType,
  FinishingType,
  PaperSize,
  PrintJobSpec,
} from "./types";

export const volumeTierSchema = z.object({
  minSheets: z.number().int().min(1),
  simplexRateVnd: z.number().int().min(0),
  duplexRateVnd: z.number().int().min(0),
});

export type VolumeTier = z.infer<typeof volumeTierSchema>;

export const pricingRulesSchema = z.object({
  paperRates: z.object({
    A4: z.object({
      bw: z.array(volumeTierSchema).min(1),
      color: z.array(volumeTierSchema).min(1),
    }),
    A3: z.object({
      bw: z.array(volumeTierSchema).min(1),
      color: z.array(volumeTierSchema).min(1),
    }),
    A5: z.object({
      bw: z.array(volumeTierSchema).min(1),
      color: z.array(volumeTierSchema).min(1),
    }),
  }),
  coverFeesVnd: z.object({
    none: z.number().int().min(0),
    clear_plastic: z.number().int().min(0),
    colored_cardstock: z.number().int().min(0),
    thick_cardstock: z.number().int().min(0),
  }),
  finishingFeesVnd: z.object({
    none: z.number().int().min(0),
    staple: z.number().int().min(0),
    tape_bind: z.number().int().min(0),
    spiral_bind: z.number().int().min(0),
    laminate: z.number().int().min(0),
  }),
  minimumOrderVnd: z.number().int().min(0),
});

export type PricingRulesConfig = z.infer<typeof pricingRulesSchema>;

export const DEFAULT_PRICING_RULES: PricingRulesConfig = {
  paperRates: {
    A4: {
      bw: [
        { minSheets: 1, simplexRateVnd: 500, duplexRateVnd: 600 },
        { minSheets: 20, simplexRateVnd: 400, duplexRateVnd: 500 },
        { minSheets: 100, simplexRateVnd: 350, duplexRateVnd: 400 },
      ],
      color: [
        { minSheets: 1, simplexRateVnd: 2000, duplexRateVnd: 3500 },
        { minSheets: 20, simplexRateVnd: 1500, duplexRateVnd: 2500 },
      ],
    },
    A3: {
      bw: [
        { minSheets: 1, simplexRateVnd: 1000, duplexRateVnd: 1500 },
        { minSheets: 20, simplexRateVnd: 800, duplexRateVnd: 1200 },
      ],
      color: [
        { minSheets: 1, simplexRateVnd: 5000, duplexRateVnd: 8000 },
        { minSheets: 20, simplexRateVnd: 4000, duplexRateVnd: 6500 },
      ],
    },
    A5: {
      bw: [
        { minSheets: 1, simplexRateVnd: 300, duplexRateVnd: 400 },
        { minSheets: 50, simplexRateVnd: 250, duplexRateVnd: 300 },
      ],
      color: [
        { minSheets: 1, simplexRateVnd: 1200, duplexRateVnd: 2000 },
        { minSheets: 50, simplexRateVnd: 1000, duplexRateVnd: 1600 },
      ],
    },
  },
  coverFeesVnd: {
    none: 0,
    clear_plastic: 3000,
    colored_cardstock: 2000,
    thick_cardstock: 5000,
  },
  finishingFeesVnd: {
    none: 0,
    staple: 1000,
    tape_bind: 5000,
    spiral_bind: 15000,
    laminate: 5000,
  },
  minimumOrderVnd: 1000,
};

export type PageRangeResult =
  | { valid: true; pageCount: number }
  | { valid: false; error: string };

/**
 * Parses a page range expression ("all", "1-10", "1-5, 8, 10-12") against totalPages.
 * Overlapping spans are deduplicated so pages are never double-counted.
 */
export function parsePageRange(
  range: string,
  totalPages: number,
): PageRangeResult {
  if (!Number.isInteger(totalPages) || totalPages < 1) {
    return { valid: false, error: "Total pages must be a positive integer." };
  }

  const trimmed = range.trim();
  if (trimmed === "" || trimmed.toLowerCase() === "all") {
    return { valid: true, pageCount: totalPages };
  }

  const tokens = trimmed.split(",");
  const selected = new Set<number>();

  for (const rawToken of tokens) {
    const token = rawToken.trim();
    if (!token) {
      return { valid: false, error: "Empty segment in page range." };
    }

    const singleMatch = /^(\d+)$/.exec(token);
    if (singleMatch) {
      const page = Number(singleMatch[1]);
      if (page < 1 || page > totalPages) {
        return {
          valid: false,
          error: `Page ${page} is out of bounds (1-${totalPages}).`,
        };
      }
      selected.add(page);
      continue;
    }

    const spanMatch = /^(\d+)\s*-\s*(\d+)$/.exec(token);
    if (spanMatch) {
      const start = Number(spanMatch[1]);
      const end = Number(spanMatch[2]);
      if (start < 1 || end > totalPages || start > end) {
        return {
          valid: false,
          error: `Invalid page span "${token}" for document of ${totalPages} pages.`,
        };
      }
      for (let p = start; p <= end; p++) {
        selected.add(p);
      }
      continue;
    }

    return { valid: false, error: `Invalid page range token "${token}".` };
  }

  return { valid: true, pageCount: selected.size };
}

/**
 * Resolves a page range expression ("all", "1-5, 8") into an ascending array
 * of 1-based page numbers. Falls back cleanly to all pages if invalid.
 */
export function resolvePageRangePages(
  range: string,
  totalPages: number,
): number[] {
  if (!Number.isInteger(totalPages) || totalPages < 1) {
    return [];
  }

  const allPages = () => Array.from({ length: totalPages }, (_, i) => i + 1);
  const trimmed = range.trim();
  if (trimmed === "" || trimmed.toLowerCase() === "all") {
    return allPages();
  }

  const tokens = trimmed.split(",");
  const selected = new Set<number>();

  for (const rawToken of tokens) {
    const token = rawToken.trim();
    if (!token) return allPages();

    const singleMatch = /^(\d+)$/.exec(token);
    if (singleMatch) {
      const page = Number(singleMatch[1]);
      if (page < 1 || page > totalPages) return allPages();
      selected.add(page);
      continue;
    }

    const spanMatch = /^(\d+)\s*-\s*(\d+)$/.exec(token);
    if (spanMatch) {
      const start = Number(spanMatch[1]);
      const end = Number(spanMatch[2]);
      if (start < 1 || end > totalPages || start > end) return allPages();
      for (let p = start; p <= end; p++) {
        selected.add(p);
      }
      continue;
    }

    return allPages();
  }

  return Array.from(selected).sort((a, b) => a - b);
}

export function selectVolumeTier(
  paperRates: Record<PaperSize, Record<ColorMode, VolumeTier[]>>,
  paperSize: PaperSize,
  colorMode: ColorMode,
  totalSheets: number,
): VolumeTier {
  const sorted = [...paperRates[paperSize][colorMode]].sort(
    (a, b) => a.minSheets - b.minSheets,
  );
  let chosen = sorted[0];
  for (const tier of sorted) {
    if (tier.minSheets <= totalSheets) {
      chosen = tier;
    }
  }
  return chosen;
}

export interface PrintJobQuote {
  selectedPages: number | null;
  logicalSidesPerCopy: number | null;
  physicalSheetsPerCopy: number | null;
  duplexSheetsPerCopy: number | null;
  simplexSheetsPerCopy: number | null;
  totalSheets: number | null;
  appliedTierMinSheets: number | null;
  printingCostPerCopyVnd: number;
  coverFeePerCopyVnd: number;
  finishingFeePerCopyVnd: number;
  jobPriceVnd: number;
  isEstimate: boolean;
}

export function calculatePrintJobPrice(
  job: PrintJobSpec,
  rules: PricingRulesConfig,
): PrintJobQuote {
  if (!Number.isInteger(job.copies) || job.copies < 1) {
    throw new Error("Copies must be a positive integer.");
  }

  const coverFeePerCopyVnd = rules.coverFeesVnd[job.coverType];
  const finishingFeePerCopyVnd = rules.finishingFeesVnd[job.finishing];
  const isEstimate =
    job.jobKind === "office" ||
    job.detectedPages === null ||
    job.colorMode === "color";

  if (job.detectedPages === null) {
    const jobPriceVnd =
      (coverFeePerCopyVnd + finishingFeePerCopyVnd) * job.copies;
    return {
      selectedPages: null,
      logicalSidesPerCopy: null,
      physicalSheetsPerCopy: null,
      duplexSheetsPerCopy: null,
      simplexSheetsPerCopy: null,
      totalSheets: null,
      appliedTierMinSheets: null,
      printingCostPerCopyVnd: 0,
      coverFeePerCopyVnd,
      finishingFeePerCopyVnd,
      jobPriceVnd,
      isEstimate: true,
    };
  }

  const rangeResult = parsePageRange(job.pageRange, job.detectedPages);
  if (!rangeResult.valid) {
    throw new Error(rangeResult.error);
  }

  const selectedPages = rangeResult.pageCount;
  const logicalSidesPerCopy = Math.ceil(selectedPages / job.pagesPerSide);
  const duplexSheetsPerCopy =
    job.sides === "duplex" ? Math.floor(logicalSidesPerCopy / 2) : 0;
  const simplexSheetsPerCopy =
    job.sides === "duplex" ? logicalSidesPerCopy % 2 : logicalSidesPerCopy;
  const physicalSheetsPerCopy = duplexSheetsPerCopy + simplexSheetsPerCopy;
  const totalSheets = physicalSheetsPerCopy * job.copies;

  const tier = selectVolumeTier(
    rules.paperRates,
    job.paperSize,
    job.colorMode,
    totalSheets,
  );

  const printingCostPerCopyVnd =
    duplexSheetsPerCopy * tier.duplexRateVnd +
    simplexSheetsPerCopy * tier.simplexRateVnd;

  const jobPriceVnd =
    (printingCostPerCopyVnd + coverFeePerCopyVnd + finishingFeePerCopyVnd) *
    job.copies;

  return {
    selectedPages,
    logicalSidesPerCopy,
    physicalSheetsPerCopy,
    duplexSheetsPerCopy,
    simplexSheetsPerCopy,
    totalSheets,
    appliedTierMinSheets: tier.minSheets,
    printingCostPerCopyVnd,
    coverFeePerCopyVnd,
    finishingFeePerCopyVnd,
    jobPriceVnd,
    isEstimate,
  };
}

export function roundVnd(
  amount: number,
  roundingUnitVnd: number,
  minimumOrderVnd: number,
): number {
  if (amount <= 0) {
    return 0;
  }
  const rounded =
    roundingUnitVnd <= 1
      ? Math.round(amount)
      : Math.round(amount / roundingUnitVnd) * roundingUnitVnd;
  return Math.max(rounded, minimumOrderVnd);
}

export interface OrderQuoteOptions {
  roundingUnitVnd: number;
  depositThresholdVnd: number;
}

export interface OrderQuote {
  jobQuotes: PrintJobQuote[];
  rawTotalVnd: number;
  estimatedPriceVnd: number;
  isPriceEstimate: boolean;
  requiresDeposit: boolean;
}

export function calculateOrderQuote(
  jobs: PrintJobSpec[],
  rules: PricingRulesConfig,
  options: OrderQuoteOptions,
): OrderQuote {
  const jobQuotes = jobs.map((job) => calculatePrintJobPrice(job, rules));
  const rawTotalVnd = jobQuotes.reduce((sum, q) => sum + q.jobPriceVnd, 0);
  const estimatedPriceVnd = roundVnd(
    rawTotalVnd,
    options.roundingUnitVnd,
    rules.minimumOrderVnd,
  );
  const isPriceEstimate = jobQuotes.some((q) => q.isEstimate);
  const requiresDeposit = estimatedPriceVnd >= options.depositThresholdVnd;

  return {
    jobQuotes,
    rawTotalVnd,
    estimatedPriceVnd,
    isPriceEstimate,
    requiresDeposit,
  };
}

export function formatVnd(amount: number): string {
  return `${new Intl.NumberFormat("vi-VN").format(amount)}đ`;
}
