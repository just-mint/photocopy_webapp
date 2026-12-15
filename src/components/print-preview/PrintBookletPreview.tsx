"use client";

import { ChevronDown, ChevronUp, Box } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";
import {
  COLOR_LABELS,
  COVER_LABELS,
  FINISHING_LABELS,
  SIDES_LABELS,
} from "@/domain/labels";
import type { PrintPreviewSpec } from "./types";

const PrintBookletCanvas = dynamic(() => import("./PrintBookletCanvas"), {
  ssr: false,
  loading: () => (
    <div className="flex h-[280px] items-center justify-center border border-line bg-subtle font-mono text-xs text-muted">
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
    <section className="surface-card p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center border border-line bg-accent text-inverse">
            <Box className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold text-ink">
              Xem trước bản in 3D
            </h2>
            <p className="truncate font-mono text-label text-muted">
              {spec.titleLabel || "Mẫu A4 mặc định"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="border border-line bg-paper px-2 py-0.5 font-mono text-xs font-bold text-ink tabular-nums">
            ×{spec.copies} bản
          </span>
          {collapsibleOnMobile ? (
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="action-sm flex items-center gap-1 bg-surface px-2.5 py-1 text-xs font-semibold text-ink"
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
            <span className="border border-line bg-ink px-2 py-0.5 font-display text-label text-inverse">
              {spec.paperSize}
            </span>
            <span className="border border-line bg-paper px-2 py-0.5 font-medium text-ink">
              {COLOR_LABELS[spec.colorMode]}
            </span>
            <span className="border border-line bg-paper px-2 py-0.5 font-medium text-ink">
              {SIDES_LABELS[spec.sides]}
            </span>
            <span className="border border-line bg-surface px-2 py-0.5 font-mono font-semibold text-ink tabular-nums">
              {spec.physicalSheets} tờ/bản
            </span>
            {spec.coverType !== "none" ? (
              <span className="border border-accent-hover bg-selected px-2 py-0.5 font-semibold text-accent-ink">
                {COVER_LABELS[spec.coverType]}
              </span>
            ) : null}
            {spec.finishing !== "none" ? (
              <span className="border border-accent-hover bg-selected px-2 py-0.5 font-semibold text-accent-ink">
                {FINISHING_LABELS[spec.finishing]}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
