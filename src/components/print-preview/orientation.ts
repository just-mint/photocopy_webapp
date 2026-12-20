import type { DocumentPreflightReport } from "@/domain/preflight";
import type { PaperOrientation } from "@/domain/types";

export type DetectedPageOrientation = "portrait" | "landscape" | "square";

export const BOOKLET_PAPER_DIMENSIONS: Record<string, { w: number; h: number }> = {
  A4: { w: 1.41, h: 2.0 },
  A3: { w: 1.72, h: 2.43 },
  A5: { w: 1.06, h: 1.5 },
};

const BASE_CAMERA_POS = { x: 1.85, y: 2.6, z: 3.05 };
// Horizontal projection factors for the default camera azimuth atan2(1.85, 3.05) ≈ 31.24°
const AZIMUTH_COS = 3.05 / Math.hypot(1.85, 3.05);
const AZIMUTH_SIN = 1.85 / Math.hypot(1.85, 3.05);
const BASELINE_A4_PORTRAIT_HALF_W =
  BOOKLET_PAPER_DIMENSIONS.A4.w * AZIMUTH_COS +
  (BOOKLET_PAPER_DIMENSIONS.A4.h / 2) * AZIMUTH_SIN;

export function getBookletCameraPosition(
  paperSize: string,
  isLandscape: boolean,
): [number, number, number] {
  const dims =
    BOOKLET_PAPER_DIMENSIONS[paperSize] ?? BOOKLET_PAPER_DIMENSIONS.A4;
  const w = isLandscape ? dims.h : dims.w;
  const h = isLandscape ? dims.w : dims.h;
  const projectedHalfW = w * AZIMUTH_COS + (h / 2) * AZIMUTH_SIN;
  const scale = Math.max(
    1,
    (projectedHalfW / BASELINE_A4_PORTRAIT_HALF_W) * 1.05,
  );
  return [
    BASE_CAMERA_POS.x * scale,
    BASE_CAMERA_POS.y * scale,
    BASE_CAMERA_POS.z * scale,
  ];
}

export function classifyDimensionsOrientation(
  width: number,
  height: number,
): DetectedPageOrientation {
  if (width > height * 1.04) return "landscape";
  if (height > width * 1.04) return "portrait";
  return "square";
}

export function resolvePreviewOrientation(params: {
  paperOrientation: PaperOrientation;
  report: DocumentPreflightReport | null;
  imageOrientations?: Array<DetectedPageOrientation | null>;
  selectedPages?: number[];
}): "portrait" | "landscape" {
  const { paperOrientation, report, imageOrientations, selectedPages } = params;
  if (paperOrientation === "portrait" || paperOrientation === "landscape") {
    return paperOrientation;
  }

  const selectedSet =
    selectedPages && selectedPages.length > 0 ? new Set(selectedPages) : null;

  if (imageOrientations && imageOrientations.length > 0) {
    let landscapeCount = 0;
    let portraitCount = 0;
    imageOrientations.forEach((ori, idx) => {
      if (selectedSet && !selectedSet.has(idx + 1)) return;
      if (ori === "landscape") landscapeCount += 1;
      else if (ori === "portrait") portraitCount += 1;
    });
    if (landscapeCount > 0 || portraitCount > 0) {
      return landscapeCount > portraitCount ? "landscape" : "portrait";
    }
  }

  if (!report) return "portrait";
  if (report.kind === "office") {
    return report.orientation === "landscape" ? "landscape" : "portrait";
  }

  const scopedPages = selectedSet
    ? report.pages.filter((page) => selectedSet.has(page.pageNumber))
    : report.pages;
  const pagesToCount = scopedPages.length > 0 ? scopedPages : report.pages;

  let landscapeCount = 0;
  let portraitCount = 0;
  for (const page of pagesToCount) {
    if (page.orientation === "landscape") landscapeCount += 1;
    else if (page.orientation === "portrait") portraitCount += 1;
  }
  return landscapeCount > portraitCount ? "landscape" : "portrait";
}

export async function detectImageOrientationInBrowser(
  file: File,
): Promise<DetectedPageOrientation | null> {
  if (typeof window === "undefined") return null;
  const objectUrl = URL.createObjectURL(file);
  try {
    return await new Promise<DetectedPageOrientation | null>((resolve) => {
      const img = new Image();
      img.onload = () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          resolve(
            classifyDimensionsOrientation(img.naturalWidth, img.naturalHeight),
          );
        } else {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
