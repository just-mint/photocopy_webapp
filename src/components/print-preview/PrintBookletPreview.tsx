"use client";

import { ChevronDown, ChevronUp, Box } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";
import {
  COLOR_LABELS,
  COVER_LABELS,
  FINISHING_LABELS,
  ORIENTATION_LABELS,
  SIDES_LABELS,
} from "@/domain/labels";
import type { PrintPreviewSpec } from "./types";

const PrintBookletCanvas = dynamic(() => import("./PrintBookletCanvas"), {
  ssr: false,
  loading: () => (
    <div className="flex h-[280px] items-center justify-center border-2 border-[#291B16] bg-[#F2E3C5] font-mono text-xs text-[#685046]">
      Đang khởi tạo xem trước 3D...
    </div>
  ),
});

interface PrintBookletPreviewProps {
  spec: PrintPreviewSpec;
  collapsibleOnMobile?: boolean;
  defaultOpenOnMobile?: boolean;
}

export function PrintBookletPreview({
  spec,
  collapsibleOnMobile = false,
  defaultOpenOnMobile = false,
}: PrintBookletPreviewProps) {
  const [mobileOpen, setMobileOpen] = useState(defaultOpenOnMobile);

  const showBody = !collapsibleOnMobile || mobileOpen;

  return (
    <section className="pixel-card p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center border-2 border-[#291B16] bg-[#B9231B] text-[#FFC83D]">
            <Box className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold text-[#291B16]">
              Xem trước bản in 3D
            </h2>
            <p className="truncate font-mono text-[11px] text-[#685046]">
              {spec.titleLabel || "Mẫu A4 mặc định"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="border-2 border-[#291B16] bg-[#FFEDAB] px-2 py-0.5 font-mono text-xs font-bold text-[#291B16] tabular-nums">
            ×{spec.copies} bản
          </span>
          {collapsibleOnMobile ? (
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="pixel-btn-sm flex items-center gap-1 bg-[#FFFCF2] px-2.5 py-1 text-xs font-semibold text-[#291B16]"
            >
              <span>{mobileOpen ? "Thu gọn" : "Xem 3D"}</span>
              {mobileOpen ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          ) : null}
        </div>
      </div>

      {showBody ? (
        <div className="mt-3.5">
          <PrintBookletCanvas spec={spec} />

          <div className="mt-3 flex flex-wrap gap-1.5 text-xs">
            <span className="border-2 border-[#291B16] bg-[#291B16] px-2 py-0.5 font-pixel text-[11px] text-[#FFC83D]">
              {spec.paperSize}
            </span>
            <span className="border-2 border-[#291B16] bg-[#FFF3D9] px-2 py-0.5 font-medium text-[#291B16]">
              {ORIENTATION_LABELS[spec.paperOrientation ?? "portrait"]}
              {spec.paperOrientationAuto ? " · Theo tệp" : ""}
            </span>
            <span className="border-2 border-[#291B16] bg-[#FFF3D9] px-2 py-0.5 font-medium text-[#291B16]">
              {COLOR_LABELS[spec.colorMode]}
            </span>
            <span className="border-2 border-[#291B16] bg-[#FFF3D9] px-2 py-0.5 font-medium text-[#291B16]">
              {SIDES_LABELS[spec.sides]}
            </span>
            <span className="border-2 border-[#291B16] bg-[#FFFCF2] px-2 py-0.5 font-mono font-semibold text-[#291B16] tabular-nums">
              {spec.physicalSheets} tờ/bản
            </span>
            {spec.coverType !== "none" ? (
              <span className="border-2 border-[#176347] bg-[#D6EED9] px-2 py-0.5 font-semibold text-[#104632]">
                {COVER_LABELS[spec.coverType]}
              </span>
            ) : null}
            {spec.finishing !== "none" ? (
              <span className="border-2 border-[#861B16] bg-[#FFD9CB] px-2 py-0.5 font-semibold text-[#861B16]">
                {FINISHING_LABELS[spec.finishing]}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
