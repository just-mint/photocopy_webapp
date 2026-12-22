import type {
  ColorMode,
  DuplexEdge,
  PagesPerSide,
  PaperOrientation,
  PaperSize,
  PrinterCapability,
  SidesMode,
} from "./types";

export interface PrinterOption {
  id: string;
  systemName: string;
  displayName: string;
  capability: PrinterCapability;
  supportsA3: boolean;
  supportsDuplex: boolean;
  portraitDuplexEdge: DuplexEdge;
  landscapeDuplexEdge: DuplexEdge;
  isDefaultBw: boolean;
  isDefaultColor: boolean;
  isEnabled: boolean;
  isHidden: boolean;
  isOnline: boolean;
  spoolerQueueCount: number;
  pendingJobsCount: number;
  pendingSheetsEstimate: number;
  sortOrder: number;
  lastSeenAt: string | null;
}

export interface DispatchJobCriteria {
  colorMode: ColorMode;
  paperSize: PaperSize;
  sides: SidesMode;
}

export function isPrinterCompatibleForJob(
  printer: PrinterOption,
  job: DispatchJobCriteria,
): boolean {
  if (!printer.isEnabled || printer.isHidden) return false;
  if (job.colorMode === "color" && printer.capability !== "color") return false;
  if (job.colorMode === "bw" && printer.capability !== "bw") return false;
  if (job.paperSize === "A3" && !printer.supportsA3) return false;
  return true;
}

/**
 * Recommends the best compatible printer for a job:
 * 1. Strict compatibility (color jobs -> color printer, B&W jobs -> B&W printer, A3 -> A3-capable).
 *    Never auto-recommends a B&W printer for a Color job or vice versa.
 * 2. Online printers outrank offline ones.
 * 3. For multiple compatible online printers (e.g. 2 B&W Ricoh machines), prefers the one with
 *    the lowest estimated remaining workload (server pending sheets + Windows spooler jobs).
 * 4. Tie-breaks by duplex support, owner default flag, and sort order.
 */
export function recommendPrinterForJob(
  printers: PrinterOption[],
  job: DispatchJobCriteria,
): PrinterOption | null {
  const compatible = printers.filter((p) => isPrinterCompatibleForJob(p, job));
  if (compatible.length === 0) return null;

  const onlineCompatible = compatible.filter((p) => p.isOnline);
  const pool = onlineCompatible.length > 0 ? onlineCompatible : compatible;

  const isDefault = (p: PrinterOption) =>
    job.colorMode === "color" ? p.isDefaultColor : p.isDefaultBw;

  // Avoid double-counting: spoolerQueueCount may already include jobs we just submitted,
  // so treat server pendingSheetsEstimate as primary and spoolerQueueCount only as extra signal
  // when server has no tracked workload on that printer.
  const workloadScore = (p: PrinterOption): number => {
    if (p.pendingSheetsEstimate > 0) return p.pendingSheetsEstimate;
    return p.spoolerQueueCount * 5;
  };

  return [...pool].sort((a, b) => {
    if (job.sides === "duplex" && a.supportsDuplex !== b.supportsDuplex) {
      return a.supportsDuplex ? -1 : 1;
    }

    const loadDiff = workloadScore(a) - workloadScore(b);
    if (loadDiff !== 0) return loadDiff;

    const defDiff = Number(isDefault(b)) - Number(isDefault(a));
    if (defDiff !== 0) return defDiff;

    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.displayName.localeCompare(b.displayName, "vi");
  })[0];
}

export function resolveDuplexEdgeForJob(
  printer: Pick<PrinterOption, "portraitDuplexEdge" | "landscapeDuplexEdge">,
  job: { paperOrientation: PaperOrientation; pagesPerSide: PagesPerSide },
): DuplexEdge {
  if (job.pagesPerSide === 2 || job.paperOrientation === "landscape") {
    return printer.landscapeDuplexEdge;
  }
  return printer.portraitDuplexEdge;
}

export type NormalizedPageRangeResult =
  | { valid: true; normalized: string | null }
  | { valid: false; error: string };

/**
 * Strictly validates and normalizes a page range string for SumatraPDF CLI.
 * Never silently drops malformed tokens (which would accidentally print all pages).
 */
export function normalizeSumatraPageRange(
  range: string,
): NormalizedPageRangeResult {
  const trimmed = range.trim();
  if (!trimmed || trimmed.toLowerCase() === "all") {
    return { valid: true, normalized: null };
  }

  const parts = trimmed
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return { valid: false, error: "Khoảng trang không hợp lệ." };
  }

  const normalizedParts: string[] = [];
  for (const part of parts) {
    const spanMatch = /^(\d+)\s*-\s*(\d+)$/.exec(part);
    if (spanMatch) {
      const start = Number(spanMatch[1]);
      const end = Number(spanMatch[2]);
      if (start < 1 || end < start) {
        return {
          valid: false,
          error: `Khoảng trang "${part}" không hợp lệ (trang đầu phải <= trang cuối và >= 1).`,
        };
      }
      normalizedParts.push(`${start}-${end}`);
      continue;
    }

    if (/^\d+$/.test(part)) {
      const page = Number(part);
      if (page < 1) {
        return {
          valid: false,
          error: `Số trang "${part}" phải lớn hơn 0.`,
        };
      }
      normalizedParts.push(String(page));
      continue;
    }

    return {
      valid: false,
      error: `Khoảng trang "${part}" không đúng định dạng (VD: 1-5, 8, 10-12).`,
    };
  }

  return { valid: true, normalized: normalizedParts.join(",") };
}

export interface SumatraPrintSettingsInput {
  copies: number;
  colorMode: ColorMode;
  sides: SidesMode;
  duplexEdge?: DuplexEdge;
  paperSize: PaperSize;
  paperOrientation: PaperOrientation;
  pageRange: string;
  /** True when the agent already sliced pageRange and imposed 2-up into the temp PDF */
  preImposedTwoUp?: boolean;
}

/**
 * Builds the comma-separated `-print-settings` argument for SumatraPDF CLI.
 * Throws if `pageRange` is malformed so we fail closed instead of printing all pages.
 * Reference: SumatraPDF 3.5.2 Print.cpp (`duplex` == `duplexlong`; landscape/2-up typically uses `duplexshort`).
 */
export function buildSumatraPrintSettings(
  input: SumatraPrintSettingsInput,
): string {
  const parts: string[] = [];

  if (!input.preImposedTwoUp) {
    const parsedRange = normalizeSumatraPageRange(input.pageRange);
    if (!parsedRange.valid) {
      throw new Error(parsedRange.error);
    }
    if (parsedRange.normalized) {
      parts.push(parsedRange.normalized);
    }
  }

  if (input.sides === "duplex") {
    const edge: DuplexEdge =
      input.duplexEdge ??
      (input.preImposedTwoUp || input.paperOrientation === "landscape"
        ? "short"
        : "long");
    parts.push(edge === "short" ? "duplexshort" : "duplexlong");
  } else {
    parts.push("simplex");
  }

  parts.push(input.colorMode === "color" ? "color" : "monochrome");

  if (input.preImposedTwoUp) {
    parts.push("landscape");
  } else if (input.paperOrientation === "landscape") {
    parts.push("landscape");
  } else if (input.paperOrientation === "portrait") {
    parts.push("portrait");
  }

  parts.push(`paper=${input.paperSize}`);
  parts.push("fit");

  const safeCopies = Math.max(1, Math.min(999, Math.trunc(input.copies || 1)));
  if (safeCopies > 1) {
    parts.push(`${safeCopies}x`);
  }

  return parts.join(",");
}

export interface AgentOnlineStatus {
  configured: boolean;
  online: boolean;
  lastSeenAt: string | null;
  host: string;
  version: string;
}

export const AGENT_ONLINE_THRESHOLD_MS = 75_000;

export function isAgentOnline(
  lastSeenAt: Date | string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!lastSeenAt) return false;
  const ts =
    typeof lastSeenAt === "string"
      ? Date.parse(lastSeenAt)
      : lastSeenAt.getTime();
  if (!Number.isFinite(ts)) return false;
  return nowMs - ts <= AGENT_ONLINE_THRESHOLD_MS;
}

export function formatDispatchJobSettingsSummary(input: {
  copies: number;
  paperSize: PaperSize | string;
  sides: SidesMode | string;
  colorMode: ColorMode | string;
  paperOrientation: PaperOrientation | string;
  pageRange: string;
  pagesPerSide: PagesPerSide | number;
}): string {
  const tokens: string[] = [
    `${input.copies} bản`,
    String(input.paperSize),
    input.colorMode === "color" ? "In màu" : "Đen trắng",
    input.sides === "duplex" ? "2 mặt" : "1 mặt",
  ];
  if (input.paperOrientation === "landscape") tokens.push("Khổ ngang");
  if (input.paperOrientation === "portrait") tokens.push("Khổ dọc");
  if (input.pagesPerSide === 2) tokens.push("2 trang/mặt");
  if (input.pageRange && input.pageRange.trim().toLowerCase() !== "all") {
    tokens.push(`Trang ${input.pageRange.trim()}`);
  }
  return tokens.join(" · ");
}
