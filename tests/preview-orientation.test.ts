import { describe, expect, it } from "vitest";
import {
  BOOKLET_PAPER_DIMENSIONS,
  classifyDimensionsOrientation,
  getBookletCameraPosition,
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

describe("preview orientation and camera framing", () => {
  it("filters PDF orientation by selectedPages in auto mode", () => {
    const mixedReport: DocumentPreflightReport = {
      kind: "pdf",
      totalPages: 3,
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
        paperOrientation: "portrait",
        report: mixedReport,
        selectedPages: [3],
      }),
    ).toBe("portrait");
  });

  it("uses detected image orientations and selectedPages for image bundles in auto mode", () => {
    expect(classifyDimensionsOrientation(1600, 900)).toBe("landscape");
    expect(classifyDimensionsOrientation(900, 1600)).toBe("portrait");
    expect(classifyDimensionsOrientation(1000, 1000)).toBe("square");

    expect(
      resolvePreviewOrientation({
        paperOrientation: "auto",
        report: null,
        imageOrientations: ["landscape"],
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

  it("frames opened landscape A4 and A3 booklets within a 400x280 viewport without clipping", () => {
    const aspect = 400 / 280;
    const halfHorizontalTan = Math.tan(((34 * Math.PI) / 180) / 2) * aspect;
    const azimuthCos = 3.05 / Math.hypot(1.85, 3.05);
    const azimuthSin = 1.85 / Math.hypot(1.85, 3.05);

    for (const paperSize of ["A4", "A3"] as const) {
      const dims = BOOKLET_PAPER_DIMENSIONS[paperSize];
      const w = dims.h; // landscape width
      const h = dims.w; // landscape height
      const projectedHalfW = w * azimuthCos + (h / 2) * azimuthSin;

      const [cx, cy, cz] = getBookletCameraPosition(paperSize, true);
      const distance = Math.hypot(cx, cy, cz);
      const visibleHalfW = distance * halfHorizontalTan;

      expect(visibleHalfW).toBeGreaterThan(projectedHalfW);
    }
  });
});
