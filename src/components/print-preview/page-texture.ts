import type { ColorMode, CoverType, PagesPerSide } from "@/domain/types";

export interface DrawPageOptions {
  colorMode: ColorMode;
  pagesPerSide: PagesPerSide;
  coverType: CoverType;
  titleLabel: string;
  sourceCanvases?: Array<CanvasImageSource | null>;
  pageNumbers?: number[];
  variant?: "cover" | "page" | "blank";
  mirrorHorizontal?: boolean;
  isLoading?: boolean;
  isOfficePlaceholder?: boolean;
}

function fillRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

function getSourceDimensions(source: CanvasImageSource): {
  w: number;
  h: number;
  ready: boolean;
} {
  if (typeof HTMLImageElement !== "undefined" && source instanceof HTMLImageElement) {
    return {
      w: source.naturalWidth,
      h: source.naturalHeight,
      ready: source.complete && source.naturalWidth > 0,
    };
  }
  if (
    typeof HTMLCanvasElement !== "undefined" &&
    source instanceof HTMLCanvasElement
  ) {
    return {
      w: source.width,
      h: source.height,
      ready: source.width > 0 && source.height > 0,
    };
  }
  return { w: 0, h: 0, ready: false };
}

function drawFittedSource(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  bw: boolean,
) {
  const dims = getSourceDimensions(source);
  if (!dims.ready) return;

  const scale = Math.min(boxW / dims.w, boxH / dims.h);
  const drawW = dims.w * scale;
  const drawH = dims.h * scale;
  const dx = boxX + (boxW - drawW) / 2;
  const dy = boxY + (boxH - drawH) / 2;

  ctx.save();
  if (bw) {
    ctx.filter = "grayscale(100%) contrast(1.06)";
  }
  ctx.drawImage(source, dx, dy, drawW, drawH);
  ctx.restore();
}

function drawPageFooter(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  label: string,
  leftNote?: string,
) {
  ctx.fillStyle = "#E4E4E7";
  ctx.fillRect(36, h - 42, w - 72, 1.5);
  if (leftNote) {
    ctx.fillStyle = "#71717A";
    ctx.font = "500 12px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(leftNote, 36, h - 19);
  }
  ctx.fillStyle = "#71717A";
  ctx.font = "500 13px system-ui, sans-serif";
  ctx.textAlign = "right";
  ctx.fillText(label, w - 36, h - 19);
  ctx.textAlign = "left";
}

function drawLoadingPlaceholder(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  pageNumbers: number[],
) {
  ctx.fillStyle = "#FFFDF9";
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = "#ECE8DF";
  ctx.lineWidth = 2;
  ctx.strokeRect(28, 28, w - 56, h - 56);

  ctx.fillStyle = "#E7E3DA";
  ctx.fillRect(54, 72, 160, 12);
  ctx.fillStyle = "#F1EFE9";
  for (let i = 0; i < 6; i++) {
    ctx.fillRect(54, 112 + i * 24, w - 108 - (i % 2) * 44, 9);
  }

  const label =
    pageNumbers.length > 1
      ? `Đang tải trang ${pageNumbers[0]}–${pageNumbers[1]}...`
      : pageNumbers.length === 1
        ? `Đang tải trang ${pageNumbers[0]}...`
        : "Đang tải trang...";

  ctx.fillStyle = "#78716C";
  ctx.font = "500 14px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(label, w / 2, h / 2 + 12);
  ctx.textAlign = "left";
}

function drawDocumentSheet(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  colorMode: ColorMode,
  pagesPerSide: PagesPerSide,
  titleLabel: string,
  pageNumber: number,
  isOfficePlaceholder?: boolean,
) {
  const isColor = colorMode === "color";
  const primary = isColor ? "#1E40AF" : "#27272A";
  const secondary = isColor ? "#0F766E" : "#52525B";
  const accent = isColor ? "#D97706" : "#71717A";
  const tint = isColor ? "#EFF6FF" : "#F4F4F5";
  const officeNote = isOfficePlaceholder ? "Bố cục Word/Excel" : undefined;

  ctx.fillStyle = "#FFFDF9";
  ctx.fillRect(0, 0, w, h);

  if (pagesPerSide === 2) {
    const isLandscape = w > h;
    const padX = 36;
    const baseSlide = (pageNumber - 1) * 2 + 1;

    if (isLandscape) {
      const gapX = 20;
      const slideW = (w - padX * 2 - gapX) / 2;
      const slideH = h - 104;
      const sy = 40;

      for (let s = 0; s < 2; s++) {
        const sx = padX + s * (slideW + gapX);
        ctx.fillStyle = "#FFFFFF";
        ctx.strokeStyle = "#E4E4E7";
        ctx.lineWidth = 2;
        ctx.fillRect(sx, sy, slideW, slideH);
        ctx.strokeRect(sx, sy, slideW, slideH);

        ctx.fillStyle = s % 2 === 0 ? primary : secondary;
        ctx.fillRect(sx, sy, slideW, 40);

        ctx.fillStyle = "#FFFFFF";
        ctx.font = "600 13px system-ui, sans-serif";
        ctx.fillText(`Mục ${baseSlide + s}`, sx + 16, sy + 25);

        for (let b = 0; b < 4; b++) {
          ctx.fillStyle = secondary;
          ctx.beginPath();
          ctx.arc(sx + 24, sy + 72 + b * 28, 4, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = "#3F3F46";
          ctx.fillRect(sx + 38, sy + 67 + b * 28, Math.max(80, slideW - 64 - b * 14), 8);
        }

        const chartW = slideW - 36;
        const chartH = Math.max(80, slideH - 210);
        const chartX = sx + 18;
        const chartY = sy + slideH - chartH - 18;
        ctx.fillStyle = tint;
        ctx.fillRect(chartX, chartY, chartW, chartH);
        const offset = (pageNumber + s) % 4;
        const bars = [34, 62, 48, 72];
        const barColors = [primary, secondary, accent, primary];
        bars.forEach((_, bi) => {
          const val = Math.min(chartH - 16, bars[(bi + offset) % bars.length]);
          ctx.fillStyle = barColors[bi];
          ctx.fillRect(chartX + 18 + bi * 32, chartY + chartH - 10 - val, 18, val);
        });
      }
    } else {
      const gapY = 22;
      const slideH = (h - 128 - gapY) / 2;
      const slideW = w - padX * 2;

      for (let s = 0; s < 2; s++) {
        const sy = 44 + s * (slideH + gapY);
        ctx.fillStyle = "#FFFFFF";
        ctx.strokeStyle = "#E4E4E7";
        ctx.lineWidth = 2;
        ctx.fillRect(padX, sy, slideW, slideH);
        ctx.strokeRect(padX, sy, slideW, slideH);

        ctx.fillStyle = s % 2 === 0 ? primary : secondary;
        ctx.fillRect(padX, sy, slideW, 42);

        ctx.fillStyle = "#FFFFFF";
        ctx.font = "600 13px system-ui, sans-serif";
        ctx.fillText(`Mục ${baseSlide + s}`, padX + 18, sy + 26);

        for (let b = 0; b < 4; b++) {
          ctx.fillStyle = secondary;
          ctx.beginPath();
          ctx.arc(padX + 28, sy + 76 + b * 30, 4, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = "#3F3F46";
          ctx.fillRect(padX + 44, sy + 71 + b * 30, 155 - b * 14, 8);
        }

        const chartX = padX + slideW - 140;
        const chartY = sy + 66;
        ctx.fillStyle = tint;
        ctx.fillRect(chartX, chartY, 114, 118);
        const offset = (pageNumber + s) % 4;
        const bars = [44, 84, 62, 96];
        const barColors = [primary, secondary, accent, primary];
        bars.forEach((_, bi) => {
          const val = bars[(bi + offset) % bars.length];
          ctx.fillStyle = barColors[bi];
          ctx.fillRect(chartX + 14 + bi * 24, chartY + 104 - val, 14, val);
        });
      }
    }

    drawPageFooter(ctx, w, h, `Trang ${pageNumber}`, officeNote);
    return;
  }

  const isLandscape = w > h;
  const margin = isLandscape ? 32 : 44;
  const contentW = w - margin * 2;
  const maxContentY = h - 56;
  const layoutVariant = (pageNumber - 1) % 3;

  if (pageNumber === 1) {
    ctx.fillStyle = primary;
    ctx.fillRect(margin, margin, contentW, 6);

    ctx.fillStyle = "#18181B";
    ctx.font = "600 18px system-ui, sans-serif";
    const safeTitle =
      titleLabel.slice(0, isLandscape ? 38 : 26) || "TÀI LIỆU IN";
    ctx.fillText(safeTitle, margin, margin + 34);

    ctx.fillStyle = "#71717A";
    ctx.fillRect(margin, margin + 48, 180, 7);

    const summaryY = margin + 70;
    const summaryH = isLandscape ? 86 : 104;
    ctx.fillStyle = tint;
    fillRoundedRect(ctx, margin, summaryY, contentW, summaryH, 8);
    ctx.fillStyle = primary;
    ctx.fillRect(margin + 16, summaryY + 16, 130, 10);
    ctx.fillStyle = "#52525B";
    ctx.fillRect(margin + 16, summaryY + 38, contentW - 48, 8);
    ctx.fillRect(margin + 16, summaryY + 56, contentW - 84, 8);
    if (!isLandscape) {
      ctx.fillRect(margin + 16, summaryY + 76, contentW - 110, 8);
    }

    const barHeights = [54, 92, 74, 118, 88, 106];
    const palette = [primary, secondary, accent, primary, secondary, accent];

    if (isLandscape) {
      const bodyY = summaryY + summaryH + 20;
      const bodyH = Math.max(96, maxContentY - bodyY);
      const colGap = 24;
      const leftW = Math.floor((contentW - colGap) * 0.48);
      const rightX = margin + leftW + colGap;
      const rightW = contentW - leftW - colGap;

      let cursorY = bodyY + 6;
      for (let p = 0; p < 10 && cursorY + 8 <= maxContentY; p++) {
        ctx.fillStyle = p % 4 === 0 ? "#18181B" : "#27272A";
        ctx.fillRect(
          margin,
          cursorY,
          Math.max(80, leftW - (p % 3 === 2 ? 44 : (p % 2) * 18)),
          8,
        );
        cursorY += 20;
      }

      ctx.strokeStyle = "#E4E4E7";
      ctx.lineWidth = 2;
      ctx.strokeRect(rightX, bodyY, rightW, bodyH);

      const chartPadX = 18;
      const barStep = (rightW - chartPadX * 2) / barHeights.length;
      const barW = Math.max(16, Math.min(34, barStep - 12));
      const maxBarH = Math.max(24, bodyH - 28);
      barHeights.forEach((bh, i) => {
        const scaledH = Math.round((bh / 120) * maxBarH);
        ctx.fillStyle = palette[i];
        ctx.fillRect(
          rightX + chartPadX + i * barStep + (barStep - barW) / 2,
          bodyY + bodyH - 14 - scaledH,
          barW,
          scaledH,
        );
      });
    } else {
      let cursorY = summaryY + summaryH + 26;
      for (let p = 0; p < 5 && cursorY + 8 <= maxContentY; p++) {
        ctx.fillStyle = "#27272A";
        ctx.fillRect(margin, cursorY, contentW - (p % 2 === 0 ? 12 : 48), 8);
        cursorY += 20;
      }

      const boxY = cursorY + 14;
      const boxH = Math.min(160, Math.max(84, maxContentY - boxY - 68));
      if (boxY + boxH <= maxContentY) {
        ctx.strokeStyle = "#E4E4E7";
        ctx.lineWidth = 2;
        ctx.strokeRect(margin, boxY, contentW, boxH);

        const maxBarH = Math.max(24, boxH - 28);
        const barStep = (contentW - 40) / barHeights.length;
        const barW = Math.max(18, Math.min(34, barStep - 14));
        barHeights.forEach((bh, i) => {
          const scaledH = Math.round((bh / 120) * maxBarH);
          ctx.fillStyle = palette[i];
          ctx.fillRect(
            margin + 20 + i * barStep + (barStep - barW) / 2,
            boxY + boxH - 14 - scaledH,
            barW,
            scaledH,
          );
        });
      }

      let footY = boxY + boxH + 22;
      for (let p = 0; p < 3 && footY + 8 <= maxContentY; p++) {
        ctx.fillStyle = "#3F3F46";
        ctx.fillRect(margin, footY, contentW - (p === 2 ? 120 : 18), 8);
        footY += 20;
      }
    }
  } else if (layoutVariant === 1) {
    ctx.fillStyle = secondary;
    ctx.fillRect(margin, margin, 96, 5);
    ctx.fillStyle = "#18181B";
    ctx.font = "600 16px system-ui, sans-serif";
    ctx.fillText(`Phần ${pageNumber} · Nội dung chi tiết`, margin, margin + 28);

    const introLines = isLandscape ? 3 : 6;
    let cursorY = margin + 50;
    for (let p = 0; p < introLines && cursorY + 8 <= maxContentY; p++) {
      ctx.fillStyle = p % 3 === 2 ? "#52525B" : "#27272A";
      ctx.fillRect(
        margin,
        cursorY,
        contentW - (p === introLines - 1 ? 96 : (p % 3) * 20),
        8,
      );
      cursorY += 19;
    }

    const tableY = cursorY + 12;
    const rowH = isLandscape ? 30 : 34;
    const col2X = margin + Math.round(contentW * 0.45);
    const col3X = margin + Math.round(contentW * 0.76);
    const maxDataRows = Math.max(
      1,
      Math.min(5, Math.floor((maxContentY - tableY - rowH) / rowH)),
    );

    ctx.fillStyle = primary;
    ctx.fillRect(margin, tableY, contentW, rowH);
    ctx.fillStyle = "#FFFFFF";
    const headerTextY = tableY + Math.round((rowH - 8) / 2);
    ctx.fillRect(margin + 14, headerTextY, 110, 8);
    ctx.fillRect(col2X, headerTextY, 85, 8);
    ctx.fillRect(col3X, headerTextY, 70, 8);

    for (let r = 1; r <= maxDataRows; r++) {
      const ry = tableY + r * rowH;
      ctx.fillStyle = r % 2 === 0 ? "#F8FAFC" : "#FFFFFF";
      ctx.fillRect(margin, ry, contentW, rowH);
      ctx.strokeStyle = "#E4E4E7";
      ctx.lineWidth = 1;
      ctx.strokeRect(margin, ry, contentW, rowH);

      const cellY = ry + Math.round((rowH - 7) / 2);
      ctx.fillStyle = "#3F3F46";
      ctx.fillRect(margin + 14, cellY, 130 - (r % 3) * 18, 7);
      ctx.fillStyle = "#71717A";
      ctx.fillRect(col2X, cellY, 74, 7);
      ctx.fillStyle = r % 2 === 1 ? secondary : accent;
      ctx.fillRect(col3X, cellY, 52, 7);
    }

    let noteY = tableY + (maxDataRows + 1) * rowH + 20;
    for (let p = 0; p < 5 && noteY + 8 <= maxContentY; p++) {
      ctx.fillStyle = "#27272A";
      ctx.fillRect(margin, noteY, contentW - (p === 4 ? 130 : 16), 8);
      noteY += 20;
    }
  } else {
    ctx.fillStyle = primary;
    ctx.fillRect(margin, margin, 72, 5);
    ctx.fillStyle = "#18181B";
    ctx.font = "600 16px system-ui, sans-serif";
    ctx.fillText(`Phần ${pageNumber} · Tổng hợp số liệu`, margin, margin + 28);

    const cardW = (contentW - 18) / 2;
    const cardY = margin + 48;
    const cardH = isLandscape ? 114 : 134;
    for (let c = 0; c < 2; c++) {
      const cx = margin + c * (cardW + 18);
      ctx.fillStyle = tint;
      fillRoundedRect(ctx, cx, cardY, cardW, cardH, 8);
      ctx.fillStyle = c === 0 ? primary : secondary;
      ctx.fillRect(cx + 16, cardY + 16, cardW - 48, 10);
      ctx.fillStyle = "#3F3F46";
      ctx.fillRect(cx + 16, cardY + 40, cardW - 32, 8);
      ctx.fillRect(cx + 16, cardY + 58, cardW - 52, 8);
      ctx.fillRect(cx + 16, cardY + 76, cardW - 40, 8);
      if (cardH >= 110) {
        ctx.fillStyle = accent;
        ctx.fillRect(cx + 16, cardY + cardH - 22, 64, 8);
      }
    }

    let cursorY = cardY + cardH + 22;
    for (let p = 0; p < 14 && cursorY + 8 <= maxContentY; p++) {
      if (p === 6) {
        cursorY += 14;
        if (cursorY + 8 > maxContentY) break;
        continue;
      }
      ctx.fillStyle = p % 4 === 0 ? "#18181B" : "#3F3F46";
      ctx.fillRect(
        margin,
        cursorY,
        contentW - (p % 5 === 4 ? 110 : (p % 3) * 22),
        8,
      );
      cursorY += 20;
    }
  }

  drawPageFooter(ctx, w, h, `Trang ${pageNumber}`, officeNote);
}

export function drawPageTexture(
  canvas: HTMLCanvasElement,
  opts: DrawPageOptions,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  ctx.save();
  if (opts.mirrorHorizontal) {
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
  }

  const variant =
    opts.variant ??
    (opts.coverType === "colored_cardstock" ||
    opts.coverType === "thick_cardstock"
      ? "cover"
      : "page");

  if (variant === "blank") {
    ctx.fillStyle = "#FAF8F3";
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = "#ECE8DF";
    ctx.lineWidth = 2;
    ctx.strokeRect(26, 26, w - 52, h - 52);

    ctx.fillStyle = "#A8A29E";
    ctx.font = "500 15px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Mặt sau trắng · In 1 mặt", w / 2, h / 2);
    ctx.textAlign = "left";
    ctx.restore();
    return;
  }

  if (
    variant === "cover" &&
    (opts.coverType === "colored_cardstock" ||
      opts.coverType === "thick_cardstock")
  ) {
    const isColored = opts.coverType === "colored_cardstock";
    ctx.fillStyle = isColored ? "#DBEAFE" : "#EAE4D6";
    ctx.fillRect(0, 0, w, h);

    const frameColor =
      opts.colorMode === "color"
        ? "#1E40AF"
        : isColored
          ? "#1E3A8A"
          : "#27272A";

    ctx.strokeStyle = frameColor;
    ctx.lineWidth = 4;
    ctx.strokeRect(30, 30, w - 60, h - 60);

    ctx.fillStyle = frameColor;
    ctx.fillRect(62, 92, w - 124, 10);

    ctx.fillStyle = "#18181B";
    ctx.font = "700 22px system-ui, sans-serif";
    const coverLabel =
      opts.titleLabel.slice(0, 22).toUpperCase() || "BÌA TÀI LIỆU";
    ctx.fillText(coverLabel, 62, 160);

    ctx.fillStyle = "#52525B";
    ctx.fillRect(62, 186, 210, 8);
    ctx.fillRect(62, 206, 150, 8);

    ctx.fillStyle = frameColor;
    ctx.fillRect(w / 2 - 44, h / 2 - 8, 88, 6);

    ctx.fillStyle = "#52525B";
    ctx.fillRect(w / 2 - 70, h - 108, 140, 8);
    ctx.fillRect(w / 2 - 45, h - 88, 90, 8);
    ctx.restore();
    return;
  }

  const pageNums = opts.pageNumbers ?? [];
  const validSources = (opts.sourceCanvases ?? []).filter(
    (s): s is CanvasImageSource => s !== null && getSourceDimensions(s).ready,
  );

  if (opts.isLoading && validSources.length === 0) {
    drawLoadingPlaceholder(ctx, w, h, pageNums);
    ctx.restore();
    return;
  }

  if (validSources.length > 0) {
    ctx.fillStyle = "#FFFDF9";
    ctx.fillRect(0, 0, w, h);

    const bw = opts.colorMode === "bw";
    const marginX = 22;
    const topY = 20;
    const footerReserve = 46;
    const availW = w - marginX * 2;
    const availH = h - topY - footerReserve;

    if (opts.pagesPerSide === 2) {
      const firstSource = opts.sourceCanvases?.[0] ?? validSources[0];
      const secondSource = opts.sourceCanvases?.[1] ?? null;
      const isLandscape = w > h;

      ctx.strokeStyle = "#E4E4E7";
      ctx.lineWidth = 1.5;

      if (isLandscape) {
        const gapX = 14;
        const slotW = (availW - gapX) / 2;
        ctx.strokeRect(marginX, topY, slotW, availH);
        if (firstSource) {
          drawFittedSource(
            ctx,
            firstSource,
            marginX + 6,
            topY + 6,
            slotW - 12,
            availH - 12,
            bw,
          );
        }

        const secondX = marginX + slotW + gapX;
        ctx.strokeStyle = "#E4E4E7";
        ctx.strokeRect(secondX, topY, slotW, availH);
        if (secondSource) {
          drawFittedSource(
            ctx,
            secondSource,
            secondX + 6,
            topY + 6,
            slotW - 12,
            availH - 12,
            bw,
          );
        }
      } else {
        const gapY = 14;
        const slotH = (availH - gapY) / 2;
        ctx.strokeRect(marginX, topY, availW, slotH);
        if (firstSource) {
          drawFittedSource(
            ctx,
            firstSource,
            marginX + 6,
            topY + 6,
            availW - 12,
            slotH - 12,
            bw,
          );
        }

        const secondY = topY + slotH + gapY;
        ctx.strokeStyle = "#E4E4E7";
        ctx.strokeRect(marginX, secondY, availW, slotH);
        if (secondSource) {
          drawFittedSource(
            ctx,
            secondSource,
            marginX + 6,
            secondY + 6,
            availW - 12,
            slotH - 12,
            bw,
          );
        }
      }
    } else if (validSources[0]) {
      drawFittedSource(ctx, validSources[0], marginX, topY, availW, availH, bw);
    }

    const pageFooter =
      pageNums.length > 1
        ? `Trang ${pageNums[0]}–${pageNums[1]}`
        : pageNums.length === 1
          ? `Trang ${pageNums[0]}`
          : "";
    if (pageFooter) {
      drawPageFooter(ctx, w, h, pageFooter);
    }

    ctx.restore();
    return;
  }

  drawDocumentSheet(
    ctx,
    w,
    h,
    opts.colorMode,
    opts.pagesPerSide,
    opts.titleLabel,
    pageNums[0] ?? 1,
    opts.isOfficePlaceholder,
  );
  ctx.restore();
}

export function drawPaperEdgeTexture(
  canvas: HTMLCanvasElement,
  sheetCount: number,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = "#F3EFE6";
  ctx.fillRect(0, 0, w, h);

  const lines = Math.max(4, Math.min(48, sheetCount));
  for (let i = 1; i < lines; i++) {
    const y = (h * i) / lines;
    ctx.fillStyle =
      i % 2 === 0 ? "rgba(120,113,108,0.22)" : "rgba(255,255,255,0.45)";
    ctx.fillRect(0, y, w, 1);
  }
}
