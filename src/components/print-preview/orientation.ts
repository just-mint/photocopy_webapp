import type { DocumentPreflightReport } from "@/domain/preflight";
import type { PaperOrientation } from "@/domain/types";

export type DetectedPageOrientation = "portrait" | "landscape" | "square";

export const BOOKLET_PAPER_DIMENSIONS: Record<string, { w: number; h: number }> = {
  A4: { w: 1.41, h: 2.0 },
  A3: { w: 1.72, h: 2.43 },
  A5: { w: 1.06, h: 1.5 },
};

const BASE_CAMERA_POS = { x: 1.85, y: 2.6, z: 3.05 };
const BASE_CAMERA_DIST = Math.hypot(
  BASE_CAMERA_POS.x,
  BASE_CAMERA_POS.y,
  BASE_CAMERA_POS.z,
);
const CAM_DIR = {
  x: BASE_CAMERA_POS.x / BASE_CAMERA_DIST,
  y: BASE_CAMERA_POS.y / BASE_CAMERA_DIST,
  z: BASE_CAMERA_POS.z / BASE_CAMERA_DIST,
};
// Standard Three.js lookAt orthonormal basis for worldUp = (0, 1, 0)
const RIGHT_LEN = Math.hypot(CAM_DIR.z, CAM_DIR.x);
const CAM_RIGHT = {
  x: CAM_DIR.z / RIGHT_LEN,
  y: 0,
  z: -CAM_DIR.x / RIGHT_LEN,
};
const CAM_UP = {
  x: CAM_DIR.y * CAM_RIGHT.z - CAM_DIR.z * CAM_RIGHT.y,
  y: CAM_DIR.z * CAM_RIGHT.x - CAM_DIR.x * CAM_RIGHT.z,
  z: CAM_DIR.x * CAM_RIGHT.y - CAM_DIR.y * CAM_RIGHT.x,
};

export interface BookletCameraFraming {
  position: [number, number, number];
  target: [number, number, number];
  distance: number;
}

/**
 * Computes an exact perspective camera position that keeps all 8 corners of an
 * opened booklet spread (including thickness, cover/laminate overhang, and turn curl)
 * inside the viewport for any aspect ratio (including 320px mobile screens).
 */
export function getBookletCameraFraming(params: {
  paperSize: string;
  isLandscape: boolean;
  aspect?: number;
  stackThickness?: number;
  fovDeg?: number;
  fillRatio?: number;
}): BookletCameraFraming {
  const {
    paperSize,
    isLandscape,
    aspect = 400 / 280,
    stackThickness = 0.05,
    fovDeg = 34,
    fillRatio = 0.9,
  } = params;

  const dims =
    BOOKLET_PAPER_DIMENSIONS[paperSize] ?? BOOKLET_PAPER_DIMENSIONS.A4;
  const w = isLandscape ? dims.h : dims.w;
  const h = isLandscape ? dims.w : dims.h;

  const safeThickness = Math.max(0.032, stackThickness);
  const padX = 0.08;
  const padZ = 0.08;
  const padY = 0.08;

  const targetY = Math.max(0.08, safeThickness * 0.5);
  const halfX = w + padX;
  const halfZ = h / 2 + padZ;
  const minY = -targetY;
  const maxY = safeThickness + padY - targetY;

  const tanHalfV = Math.tan(((fovDeg * Math.PI) / 180) / 2);
  const tanHalfH = tanHalfV * Math.max(0.5, aspect);

  let requiredDist = BASE_CAMERA_DIST;
  const includePoint = (px: number, py: number, pz: number) => {
    const rx = px * CAM_RIGHT.x + py * CAM_RIGHT.y + pz * CAM_RIGHT.z;
    const ry = px * CAM_UP.x + py * CAM_UP.y + pz * CAM_UP.z;
    const rz = px * CAM_DIR.x + py * CAM_DIR.y + pz * CAM_DIR.z;
    const dH = rz + Math.abs(rx) / (fillRatio * tanHalfH);
    const dV = rz + Math.abs(ry) / (fillRatio * tanHalfV);
    if (dH > requiredDist) requiredDist = dH;
    if (dV > requiredDist) requiredDist = dV;
  };

  // Resting opened spread bounding box (all 8 corners)
  for (const sx of [-1, 1]) {
    for (const sy of [minY, maxY]) {
      for (const sz of [-1, 1]) {
        includePoint(sx * halfX, sy, sz * halfZ);
      }
    }
  }

  // Swept page-turn arc samples so mid-turn pages never clip the top/sides
  const turnHingeY = safeThickness + 0.04 - targetY;
  for (const angle of [Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4]) {
    const arcX = Math.cos(angle) * w;
    const arcY = turnHingeY + Math.sin(angle) * w;
    for (const sz of [-1, 1]) {
      includePoint(arcX, arcY, sz * (h / 2));
    }
  }

  return {
    position: [
      CAM_DIR.x * requiredDist,
      targetY + CAM_DIR.y * requiredDist,
      CAM_DIR.z * requiredDist,
    ],
    target: [0, targetY, 0],
    distance: requiredDist,
  };
}

/**
 * Matches server `bundleImagesToA4Pdf` orientation rule exactly (`width > height`).
 */
export function classifyDimensionsOrientation(
  width: number,
  height: number,
): "portrait" | "landscape" {
  return width > height ? "landscape" : "portrait";
}

export function resolvePreviewOrientation(params: {
  paperOrientation: PaperOrientation;
  report: DocumentPreflightReport | null;
  imageOrientations?: Array<DetectedPageOrientation | null>;
  extraPdfOrientations?: Record<number, "portrait" | "landscape">;
  selectedPages?: number[];
}): "portrait" | "landscape" {
  const {
    paperOrientation,
    report,
    imageOrientations,
    extraPdfOrientations,
    selectedPages,
  } = params;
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

  if (report?.kind === "office") {
    return report.orientation === "landscape" ? "landscape" : "portrait";
  }

  const pageOrientationMap = new Map<number, "portrait" | "landscape">();
  if (report?.kind === "pdf") {
    for (const page of report.pages) {
      pageOrientationMap.set(
        page.pageNumber,
        classifyDimensionsOrientation(page.widthPt, page.heightPt),
      );
    }
  }
  if (extraPdfOrientations) {
    for (const [pageKey, ori] of Object.entries(extraPdfOrientations)) {
      const num = Number(pageKey);
      if (Number.isInteger(num) && num >= 1) {
        pageOrientationMap.set(num, ori);
      }
    }
  }

  if (pageOrientationMap.size === 0) return "portrait";

  let landscapeCount = 0;
  let portraitCount = 0;

  if (selectedSet) {
    for (const pageNum of selectedSet) {
      const ori = pageOrientationMap.get(pageNum);
      if (ori === "landscape") landscapeCount += 1;
      else if (ori === "portrait") portraitCount += 1;
    }
    if (landscapeCount > 0 || portraitCount > 0) {
      return landscapeCount > portraitCount ? "landscape" : "portrait";
    }
    // Selected pages have no known dimensions yet (e.g. > page 100 while loading):
    // avoid falling back to unrelated scanned pages.
    return "portrait";
  }

  for (const ori of pageOrientationMap.values()) {
    if (ori === "landscape") landscapeCount += 1;
    else if (ori === "portrait") portraitCount += 1;
  }
  return landscapeCount > portraitCount ? "landscape" : "portrait";
}

export async function detectImageOrientationInBrowser(
  file: File,
): Promise<"portrait" | "landscape" | null> {
  if (typeof window === "undefined") return null;
  const objectUrl = URL.createObjectURL(file);
  try {
    return await new Promise<"portrait" | "landscape" | null>((resolve) => {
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
