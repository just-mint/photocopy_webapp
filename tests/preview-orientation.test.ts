import { describe, expect, it } from "vitest";
import {
  BOOKLET_PAPER_DIMENSIONS,
  classifyDimensionsOrientation,
  getBookletCameraFraming,
  resolvePreviewOrientation,
} from "@/components/print-preview/orientation";
import type { DocumentPreflightReport } from "@/domain/preflight";

function makePdfPage(
  pageNumber: number,
  orientation: "portrait" | "landscape" | "square",
) {
  return {
    pageNumber,
    widthPt: orientation === "landscape" ? 842 : 595,
    heightPt: orientation === "landscape" ? 595 : 842,
    orientation,
    inkRatio: 0.1,
    colorRatio: 0,
    leftMarginInkRatio: 0,
    rightMarginInkRatio: 0,
    isBlank: false,
    hasColor: false,
  };
}

function projectCornerToNdc(
  corner: [number, number, number],
  camPos: [number, number, number],
  target: [number, number, number],
  fovDeg: number,
  aspect: number,
): { ndcX: number; ndcY: number } {
  const fx = target[0] - camPos[0];
  const fy = target[1] - camPos[1];
  const fz = target[2] - camPos[2];
  const fLen = Math.hypot(fx, fy, fz);
  const f = [fx / fLen, fy / fLen, fz / fLen];

  // right = normalize(cross(f, worldUp(0,1,0))) = normalize(-fz, 0, fx)
  const rLen = Math.hypot(-f[2], f[0]);
  const r = [-f[2] / rLen, 0, f[0] / rLen];
  // up = cross(r, f)
  const u = [
    r[1] * f[2] - r[2] * f[1],
    r[2] * f[0] - r[0] * f[2],
    r[0] * f[1] - r[1] * f[0],
  ];

  const vx = corner[0] - camPos[0];
  const vy = corner[1] - camPos[1];
  const vz = corner[2] - camPos[2];

  const camX = vx * r[0] + vy * r[1] + vz * r[2];
  const camY = vx * u[0] + vy * u[1] + vz * u[2];
  const depth = vx * f[0] + vy * f[1] + vz * f[2];

  const tanHalfV = Math.tan(((fovDeg * Math.PI) / 180) / 2);
  const tanHalfH = tanHalfV * aspect;
  return {
    ndcX: camX / (depth * tanHalfH),
    ndcY: camY / (depth * tanHalfV),
  };
}

describe("preview orientation and camera framing", () => {
  it("filters PDF orientation by selectedPages and uses on-demand dimensions beyond page 100", () => {
    const mixedReport: DocumentPreflightReport = {
      kind: "pdf",
      totalPages: 120,
      scannedPages: 3,
      pages: [
        makePdfPage(1, "portrait"),
        makePdfPage(2, "portrait"),
        makePdfPage(3, "landscape"),
      ],
    };

    expect(
      resolvePreviewOrientation({
        paperOrientation: "auto",
        report: mixedReport,
      }),
    ).toBe("portrait");

    expect(
      resolvePreviewOrientation({
        paperOrientation: "auto",
        report: mixedReport,
        selectedPages: [3],
      }),
    ).toBe("landscape");

    expect(
      resolvePreviewOrientation({
        paperOrientation: "auto",
        report: mixedReport,
        extraPdfOrientations: { 110: "landscape", 111: "landscape" },
        selectedPages: [110, 111],
      }),
    ).toBe("landscape");

    // Does not leak unrelated scanned landscape pages when selected > scanned and still loading
    const allLandscapeFirst100: DocumentPreflightReport = {
      kind: "pdf",
      totalPages: 120,
      scannedPages: 2,
      pages: [makePdfPage(1, "landscape"), makePdfPage(2, "landscape")],
    };
    expect(
      resolvePreviewOrientation({
        paperOrientation: "auto",
        report: allLandscapeFirst100,
        selectedPages: [110],
      }),
    ).toBe("portrait");

    // Near-square PDF page (605x595) uses exact width > height rule consistently before and after page 100
    const nearSquarePdfReport: DocumentPreflightReport = {
      kind: "pdf",
      totalPages: 120,
      scannedPages: 1,
      pages: [
        {
          ...makePdfPage(1, "square"),
          widthPt: 605,
          heightPt: 595,
        },
      ],
    };
    expect(
      resolvePreviewOrientation({
        paperOrientation: "auto",
        report: nearSquarePdfReport,
        selectedPages: [1],
      }),
    ).toBe("landscape");
    expect(
      resolvePreviewOrientation({
        paperOrientation: "auto",
        report: nearSquarePdfReport,
        extraPdfOrientations: { 105: classifyDimensionsOrientation(605, 595) },
        selectedPages: [105],
      }),
    ).toBe("landscape");
  });

  it("matches PDF bundler width > height rule including near-square images", () => {
    expect(classifyDimensionsOrientation(1600, 900)).toBe("landscape");
    expect(classifyDimensionsOrientation(1020, 1000)).toBe("landscape");
    expect(classifyDimensionsOrientation(1000, 1000)).toBe("portrait");
    expect(classifyDimensionsOrientation(900, 1600)).toBe("portrait");

    expect(
      resolvePreviewOrientation({
        paperOrientation: "auto",
        report: null,
        imageOrientations: [classifyDimensionsOrientation(1020, 1000)],
      }),
    ).toBe("landscape");

    expect(
      resolvePreviewOrientation({
        paperOrientation: "auto",
        report: null,
        imageOrientations: ["portrait", "portrait", "landscape"],
        selectedPages: [3],
      }),
    ).toBe("landscape");
  });

  it("keeps all 8 corners of opened booklets inside 400x280 desktop, 320x280 mobile, and 300-sheet stacks", () => {
    const cases = [
      { width: 400, height: 280, paperSize: "A4", isLandscape: true, stackThickness: 0.032 },
      { width: 320, height: 280, paperSize: "A4", isLandscape: true, stackThickness: 0.032 },
      { width: 400, height: 280, paperSize: "A4", isLandscape: true, stackThickness: 0.442 },
      { width: 320, height: 280, paperSize: "A3", isLandscape: true, stackThickness: 0.442 },
      { width: 320, height: 280, paperSize: "A4", isLandscape: false, stackThickness: 0.442 },
    ] as const;

    for (const c of cases) {
      const aspect = c.width / c.height;
      const framing = getBookletCameraFraming({
        paperSize: c.paperSize,
        isLandscape: c.isLandscape,
        aspect,
        stackThickness: c.stackThickness,
      });

      const dims = BOOKLET_PAPER_DIMENSIONS[c.paperSize];
      const w = c.isLandscape ? dims.h : dims.w;
      const h = c.isLandscape ? dims.w : dims.h;

      for (const sx of [-1, 1]) {
        for (const y of [0, c.stackThickness]) {
          for (const sz of [-1, 1]) {
            const { ndcX, ndcY } = projectCornerToNdc(
              [sx * w, y, sz * (h / 2)],
              framing.position,
              framing.target,
              34,
              aspect,
            );
            expect(Math.abs(ndcX)).toBeLessThan(0.95);
            expect(Math.abs(ndcY)).toBeLessThan(0.95);
          }
        }
      }

      // Mid-turn page arc stays inside viewport too
      for (const angle of [Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4]) {
        for (const sz of [-1, 1]) {
          const { ndcX, ndcY } = projectCornerToNdc(
            [Math.cos(angle) * w, c.stackThickness + Math.sin(angle) * w, sz * (h / 2)],
            framing.position,
            framing.target,
            34,
            aspect,
          );
          expect(Math.abs(ndcX)).toBeLessThan(0.95);
          expect(Math.abs(ndcY)).toBeLessThan(0.95);
        }
      }
    }
  });
});
