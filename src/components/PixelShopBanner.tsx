"use client";

import { useEffect, useRef } from "react";
import { PixelLanternIcon, PixelMaiIcon } from "./TetPixelIcons";

/**
 * Vietnamese Lunar New Year (Tết Nguyên Đán — Xuân Đinh Mùi 2027) pixel-art scene
 * of the Photocopy 115 4-story corner building, decomposed into crisp depth planes:
 *   PLANE 1: Golden spring morning (08:00) sky, celebratory gold sparkles, neighbor roofs & foliage
 *   PLANE 2: 4-story chamfered Photocopy 115 corner tower, 3-bay receding wing, balcony red lanterns, festive signboard
 *   PLANE 3: Festive red/gold Tết awning + swaying lanterns, câu đối đỏ on pillars, potted hoa mai vàng with lì xì, bánh chưng & copier pulse
 *   PLANE 4: Parked silver SUV, concrete utility pole + 1px connected wires, festive scooter rider carrying a mai branch, drifting golden mai petals
 */

const W = 384;
const H = 168;

// Golden spring morning (08:00) sky ramp
const SKY_TOP = "#78CFF2";
const SKY_MID = "#A9E2F5";
const SKY_LOW = "#FFE4B5";

// Warm morning-lit corner building ramps
const SALMON_LIT = "#F8C3A4";
const SALMON_MID = "#E59A7C";
const SALMON_SHADE = "#BA694E";
const SALMON_DEEP = "#753728";

const STUCCO_LIT = "#FFFCF2";
const STUCCO_MID = "#F4E8D1";
const STUCCO_SHADE = "#D9C7AA";
const STUCCO_DARK = "#9E8B74";

const YELLOW_LIT = "#FFF09A";
const YELLOW_MID = "#FFC83D";
const YELLOW_SHADE = "#C47A18";

// Festive Tết awning & lacquer vermilion ramps
const AWNING_RED_LIT = "#FF6750";
const AWNING_RED = "#DD302D";
const AWNING_RED_DK = "#941D29";
const AWNING_CREAM = "#FFFCF2";
const AWNING_TAN = "#CBB592";

// Lantern glow & Hoa Mai ramps
const LANTERN_CORE = "#FFF4A8";
const LANTERN_GLOW = "#FFB52E";
const LANTERN_MID = "#F04424";
const LANTERN_RED = "#B9231B";
const LANTERN_DK = "#861B16";

const MAI_LIT = "#FFF79B";
const MAI_MID = "#FFDA32";
const MAI_SHADE = "#EE9818";
const BARK_BROWN = "#754329";
const BARK_DARK = "#4A2717";
const POT_RED = "#B83B29";
const POT_DARK = "#7D2418";

const COUPLET_RED = "#B91E29";
const COUPLET_GOLD = "#FFD451";

const BANH_GREEN = "#347943";
const BANH_DARK = "#176347";
const BANH_TIE = "#FFE9A0";

const SIGN_RED = "#AE1423";
const WINDOW_DARK = "#472B22";
const WINDOW_GLINT = "#C4E6F7";
const STONE_DARK = "#463936";
const GRANITE_LIT = "#B9B09E";
const GRANITE_MID = "#8F8777";
const GATE_METAL = "#6B655C";

const TREE_DK = "#21603B";
const TREE_MID = "#409447";
const TREE_LIT = "#92CA49";

const SUV_LIT = "#DDD5C6";
const SUV_MID = "#A99F8E";
const SUV_SHADE = "#6E6558";
const TIRE_INK = "#211916";

const ROAD_LIT = "#9E8A70";
const ROAD_MID = "#82705A";
const ROAD_SHADE = "#5E4F3F";

const COPIER_CYAN = "#38BDF8";
const SCAN_BRIGHT = "#BAE6FD";
const RIDER_JACKET = "#E33232";
const RIDER_JACKET_DK = "#9C1C1C";
const INK = "#291B16";

// 3x5 pixel bitmap glyphs for signboard ("PHOTOCOPY 115") & pillar stencils
const GLYPHS: Record<string, string[]> = {
  P: ["111", "101", "111", "100", "100"],
  H: ["101", "101", "111", "101", "101"],
  O: ["111", "101", "101", "101", "111"],
  T: ["111", "010", "010", "010", "010"],
  C: ["111", "100", "100", "100", "111"],
  Y: ["101", "101", "010", "010", "010"],
  "1": ["010", "110", "010", "010", "111"],
  "5": ["111", "100", "111", "001", "111"],
  A: ["010", "101", "111", "101", "101"],
  "0": ["111", "101", "101", "101", "111"],
  "2": ["111", "001", "111", "100", "111"],
};

const AWNING_LANTERN_XS = [28, 80, 105, 133, 158, 201, 232, 263, 294];
const BALCONY_LANTERN_XS = [39, 72, 105, 132, 185, 226, 267, 297];
const SWAY_STEPS = [0, 1, 1, 0, -1, -1];
const PETAL_DRIFT_X = [0, 1, 2, 1, 0, -1];
const SPARKLE_SIZES = [1, 3, 5, 3, 1, 0];

const PETAL_SEEDS = [
  { x: 12, y: 18, phase: 0 },
  { x: 46, y: 6, phase: 7 },
  { x: 64, y: 42, phase: 4 },
  { x: 112, y: 16, phase: 9 },
  { x: 148, y: 8, phase: 18 },
  { x: 198, y: 30, phase: 14 },
  { x: 230, y: 4, phase: 25 },
  { x: 254, y: 12, phase: 21 },
  { x: 288, y: 36, phase: 31 },
  { x: 332, y: 40, phase: 27 },
  { x: 168, y: 58, phase: 33 },
  { x: 358, y: 18, phase: 41 },
];

const SKY_SPARKLES = [
  { x: 10, y: 25, phase: 0 },
  { x: 205, y: 15, phase: 2 },
  { x: 283, y: 30, phase: 4 },
  { x: 362, y: 12, phase: 1 },
];

const FIREWORK_BURSTS = [
  { cx: 236, cy: 11, offset: 0, primary: "#FF6750", accent: "#FFF79B" },
  { cx: 344, cy: 14, offset: 22, primary: "#FFC83D", accent: "#FFFCF2" },
  { cx: 294, cy: 17, offset: 44, primary: "#92CA49", accent: "#FFC83D" },
];

interface PixelShopBannerProps {
  isOpen: boolean;
  shopName: string;
}

export function PixelShopBanner({ isOpen, shopName }: PixelShopBannerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rawCtx = canvas.getContext("2d");
    if (!rawCtx) return;
    const ctx = rawCtx;
    ctx.imageSmoothingEnabled = false;

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    function rect(x: number, y: number, w: number, h: number, color: string) {
      ctx.fillStyle = color;
      ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    }

    function line(x0: number, y0: number, x1: number, y1: number, color: string) {
      ctx.fillStyle = color;
      let ix0 = Math.round(x0);
      let iy0 = Math.round(y0);
      const ix1 = Math.round(x1);
      const iy1 = Math.round(y1);
      const dx = Math.abs(ix1 - ix0);
      const sx = ix0 < ix1 ? 1 : -1;
      const dy = -Math.abs(iy1 - iy0);
      const sy = iy0 < iy1 ? 1 : -1;
      let err = dx + dy;
      while (true) {
        ctx.fillRect(ix0, iy0, 1, 1);
        if (ix0 === ix1 && iy0 === iy1) break;
        const e2 = 2 * err;
        if (e2 >= dy) {
          err += dy;
          ix0 += sx;
        }
        if (e2 <= dx) {
          err += dx;
          iy0 += sy;
        }
      }
    }

    function drawText(
      text: string,
      startX: number,
      startY: number,
      color: string,
      spacePx = 2,
    ) {
      let cx = Math.round(startX);
      const cy = Math.round(startY);
      ctx.fillStyle = color;
      for (const ch of text) {
        const g = GLYPHS[ch];
        if (g) {
          for (let r = 0; r < g.length; r++) {
            for (let c = 0; c < g[r].length; c++) {
              if (g[r][c] === "1") {
                ctx.fillRect(cx + c, cy + r, 1, 1);
              }
            }
          }
          cx += 4;
        } else {
          cx += spacePx;
        }
      }
    }

    function drawRailing(x: number, y: number, w: number, h: number) {
      rect(x, y, w, 1, YELLOW_LIT);
      rect(x, y + h - 1, w, 1, YELLOW_SHADE);
      for (let rx = x; rx < x + w; rx += 3) {
        rect(rx, y + 1, 1, h - 2, YELLOW_MID);
      }
    }

    function drawBayFloor(
      x: number,
      y: number,
      w: number,
      h: number,
      hasWindow = true,
    ) {
      rect(x, y, w, h, STUCCO_SHADE);
      rect(x, y, w, 4, SALMON_DEEP);
      if (hasWindow) {
        rect(x + 4, y + 5, w - 9, h - 12, WINDOW_DARK);
        rect(x + 5, y + 6, 3, h - 15, WINDOW_GLINT);
      }
      rect(x, y + h - 7, w, 7, STUCCO_LIT);
      rect(x, y + h - 7, w, 1, YELLOW_LIT);
      drawRailing(x + 2, y + h - 11, w - 4, 4);
    }

    function drawSkySparkle(cx: number, cy: number, size: number) {
      if (size <= 0) return;
      if (size === 1) {
        rect(cx, cy, 1, 1, YELLOW_LIT);
        return;
      }
      const arm = Math.floor(size / 2);
      rect(cx - arm, cy, size, 1, YELLOW_MID);
      rect(cx, cy - arm, 1, size, YELLOW_MID);
      rect(cx, cy, 1, 1, LANTERN_CORE);
    }

    function drawFireworkBurst(
      cx: number,
      cy: number,
      phase: number,
      primary: string,
      accent: string,
    ) {
      // 18-step deterministic pixel starburst (rise -> bloom -> sparkle fade)
      if (phase >= 18) return;
      if (phase < 4) {
        // Rising golden spark trail
        const ty = cy + (4 - phase) * 4;
        rect(cx, ty, 1, 2, accent);
        rect(cx, ty + 2, 1, 2, primary);
        return;
      }
      const step = phase - 4; // 0..13
      const radius = Math.min(10, 2 + Math.floor(step * 0.8));
      const dirs = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [0.7, 0.7],
        [-0.7, 0.7],
        [0.7, -0.7],
        [-0.7, -0.7],
      ];
      if (step < 4) {
        rect(cx - 1, cy - 1, 3, 3, accent);
      }
      for (let i = 0; i < dirs.length; i++) {
        const [dx, dy] = dirs[i];
        const px = Math.round(cx + dx * radius);
        const py = Math.round(cy + dy * radius + Math.floor(step / 5));
        if (step < 10) {
          rect(px, py, 2, 2, i % 2 === 0 ? primary : accent);
        } else if ((step + i) % 2 === 0) {
          rect(px, py, 1, 1, accent);
        }
      }
    }

    function drawLantern(
      anchorX: number,
      topY: number,
      small: boolean,
      sway: number,
      pulse: boolean,
    ) {
      // Fixed 2px string anchor at top
      rect(anchorX, topY, 1, 2, INK);
      const bx = anchorX + sway;
      if (small) {
        // 7x12 balcony lantern
        rect(bx - 2, topY + 2, 5, 1, YELLOW_MID);
        rect(bx - 3, topY + 3, 7, 5, LANTERN_RED);
        rect(bx - 2, topY + 3, 5, 5, LANTERN_MID);
        rect(bx - 1, topY + 4, 3, 3, pulse ? LANTERN_CORE : LANTERN_GLOW);
        rect(bx, topY + 5, 1, 1, LANTERN_CORE);
        rect(bx - 2, topY + 8, 5, 1, YELLOW_MID);
        rect(bx, topY + 9, 1, 3, LANTERN_RED);
      } else {
        // 9x14 awning lantern
        rect(bx - 2, topY + 2, 5, 1, YELLOW_MID);
        rect(bx - 3, topY + 3, 7, 7, LANTERN_DK);
        rect(bx - 4, topY + 4, 9, 5, LANTERN_RED);
        rect(bx - 2, topY + 4, 5, 5, LANTERN_MID);
        rect(bx - 1, topY + 5, 3, 3, pulse ? LANTERN_CORE : LANTERN_GLOW);
        rect(bx, topY + 5, 1, 2, LANTERN_CORE);
        rect(bx - 2, topY + 10, 5, 1, YELLOW_MID);
        rect(bx - 1, topY + 11, 1, 3, LANTERN_RED);
        rect(bx + 1, topY + 11, 1, 2, YELLOW_MID);
      }
    }

    function drawCouplet(x: number, y: number) {
      // 9x24 vertical câu đối đỏ with 1px gold trim & 5 stacked 3x3 calligraphic motifs
      rect(x, y, 9, 24, COUPLET_RED);
      rect(x, y, 9, 1, COUPLET_GOLD);
      rect(x, y + 23, 9, 1, COUPLET_GOLD);
      rect(x, y, 1, 24, COUPLET_GOLD);
      rect(x + 8, y, 1, 24, COUPLET_GOLD);
      const strokes = [
        [0, 1, 0, 1, 1, 1, 0, 1, 0],
        [1, 1, 1, 0, 1, 0, 1, 0, 1],
        [0, 1, 1, 1, 1, 0, 0, 1, 1],
        [1, 0, 1, 1, 1, 1, 0, 1, 0],
        [1, 1, 1, 1, 0, 1, 1, 1, 1],
      ];
      for (let i = 0; i < strokes.length; i++) {
        const sy = y + 3 + i * 4;
        const pat = strokes[i];
        for (let r = 0; r < 3; r++) {
          for (let c = 0; c < 3; c++) {
            if (pat[r * 3 + c]) {
              rect(x + 3 + c, sy + r, 1, 1, COUPLET_GOLD);
            }
          }
        }
      }
    }

    function drawMaiBlossom(x: number, y: number, shimmer = false) {
      rect(x, y, 3, 3, shimmer ? MAI_LIT : MAI_MID);
      rect(x, y, 2, 1, MAI_LIT);
      rect(x + 2, y + 2, 1, 1, shimmer ? MAI_MID : MAI_SHADE);
    }

    function drawLixi(x: number, y: number, sway = 0) {
      rect(x + sway, y, 3, 5, LANTERN_RED);
      rect(x + sway, y + 1, 3, 1, YELLOW_MID);
      rect(x + 1 + sway, y + 3, 1, 1, YELLOW_LIT);
    }

    function drawPottedMaiLeft(tick: number) {
      // Main lush potted Hoa Mai Vàng flanking left side of shopfront (48,112 · 29x38)
      // Terracotta pot with gold rim
      rect(55, 138, 15, 2, YELLOW_MID);
      rect(56, 140, 13, 8, POT_RED);
      rect(56, 140, 3, 8, AWNING_RED_LIT);
      rect(66, 140, 3, 8, POT_DARK);
      rect(57, 148, 11, 2, INK);

      // Trunk & asymmetric branches
      rect(61, 126, 3, 12, BARK_BROWN);
      rect(63, 126, 1, 12, BARK_DARK);
      line(62, 130, 52, 121, BARK_BROWN);
      line(62, 127, 56, 116, BARK_BROWN);
      line(63, 128, 72, 118, BARK_BROWN);
      line(63, 125, 68, 114, BARK_BROWN);

      // Subtle fresh green spring buds
      rect(51, 120, 2, 2, TREE_MID);
      rect(71, 123, 2, 2, TREE_MID);
      rect(61, 114, 2, 2, TREE_LIT);

      // Clustered 3x3 golden Hoa Mai blossoms with gentle shimmer
      const blooms = [
        [49, 119],
        [53, 116],
        [57, 113],
        [62, 112],
        [66, 114],
        [71, 116],
        [73, 120],
        [55, 122],
        [60, 119],
        [66, 120],
        [51, 125],
        [69, 125],
      ];
      const shimmerIdx = prefersReducedMotion ? -1 : Math.floor(tick / 4) % blooms.length;
      blooms.forEach(([bx, by], idx) => {
        drawMaiBlossom(bx, by, idx === shimmerIdx || idx === (shimmerIdx + 5) % blooms.length);
      });

      // Gently swaying red lì xì lucky envelopes
      const lixiSway = prefersReducedMotion ? 0 : (Math.floor(tick / 6) % 2 === 0 ? 0 : 1);
      drawLixi(54, 123, lixiSway);
      drawLixi(68, 119, 1 - lixiSway);
    }

    function drawPottedMaiRight(tick: number) {
      // Companion potted Hoa Mai Vàng at right of entrance (171,116 · 13x33)
      rect(172, 140, 11, 2, YELLOW_MID);
      rect(173, 142, 9, 6, POT_RED);
      rect(173, 142, 2, 6, AWNING_RED_LIT);
      rect(180, 142, 2, 6, POT_DARK);
      rect(174, 148, 7, 1, INK);

      rect(176, 126, 2, 14, BARK_BROWN);
      line(177, 131, 172, 123, BARK_BROWN);
      line(177, 127, 182, 120, BARK_BROWN);
      rect(173, 121, 2, 2, TREE_MID);

      const blooms = [
        [171, 122],
        [174, 118],
        [178, 117],
        [181, 120],
        [175, 124],
        [179, 126],
      ];
      const shimmerIdx = prefersReducedMotion ? -1 : Math.floor(tick / 5) % blooms.length;
      blooms.forEach(([bx, by], idx) => {
        drawMaiBlossom(bx, by, idx === shimmerIdx);
      });
      const lixiSway = prefersReducedMotion ? 0 : (Math.floor(tick / 7) % 2 === 0 ? 0 : -1);
      drawLixi(177, 125, lixiSway);
    }

    function drawBanhChung(x: number, y: number, size: number) {
      rect(x, y, size, size, BANH_DARK);
      rect(x + 1, y + 1, size - 2, size - 2, BANH_GREEN);
      const mid = Math.floor(size / 2);
      rect(x + mid, y, 1, size, BANH_TIE);
      rect(x, y + mid, size, 1, BANH_TIE);
    }

    function renderScene(tick: number) {
      // --- PLANE 1: GOLDEN SPRING MORNING SKY & DISTANT NEIGHBORS ---
      rect(0, 0, W, 30, SKY_TOP);
      rect(0, 30, W, 30, SKY_MID);
      rect(0, 60, W, 84, SKY_LOW);

      // Subtle festive gold sky sparkles + periodic pixel fireworks (behind architecture)
      const sparkleStep = prefersReducedMotion ? 2 : Math.floor(tick / 3);
      for (const sp of SKY_SPARKLES) {
        const size = SPARKLE_SIZES[(sparkleStep + sp.phase) % SPARKLE_SIZES.length];
        drawSkySparkle(sp.x, sp.y, size);
      }
      if (!prefersReducedMotion) {
        for (const fw of FIREWORK_BURSTS) {
          const fwPhase = (tick + fw.offset) % 66;
          drawFireworkBurst(fw.cx, fw.cy, fwPhase, fw.primary, fw.accent);
        }
      } else {
        drawFireworkBurst(344, 14, 9, "#FFC83D", "#FFFCF2");
      }

      // Left neighboring building shadow edge & spring green tree canopy with mai buds
      rect(0, 26, 26, 86, STUCCO_SHADE);
      rect(0, 74, 24, 34, WINDOW_DARK);
      rect(4, 78, 12, 22, STUCCO_MID);
      rect(0, 0, 26, 32, TREE_DK);
      rect(2, 2, 20, 22, TREE_MID);
      rect(6, 4, 14, 12, TREE_LIT);

      // Right cream neighbor house (grounded cleanly to road curb y=148)
      rect(310, 44, 74, 104, STUCCO_MID);
      rect(310, 44, 74, 4, STUCCO_LIT);
      rect(342, 32, 42, 16, STUCCO_SHADE);
      rect(346, 30, 34, 3, SALMON_SHADE);
      for (let fy = 52; fy <= 98; fy += 24) {
        rect(316, fy, 16, 13, WINDOW_DARK);
        rect(316, fy + 14, 30, 6, STUCCO_LIT);
        rect(352, fy + 4, 20, 10, WINDOW_DARK);
      }
      rect(322, 82, 22, 8, COUPLET_RED); // neighbor festive Tết banner
      rect(324, 85, 18, 2, COUPLET_GOLD);
      rect(334, 120, 34, 8, BANH_DARK); // street umbrella jade green
      rect(348, 128, 8, 16, STUCCO_DARK);

      // --- PLANE 2: 4-STORY CORNER BUILDING ---
      const wingBays = [
        { x: 172, w: 46, topY: 16, rowH: 30 },
        { x: 218, w: 44, topY: 24, rowH: 28 },
        { x: 262, w: 48, topY: 32, rowH: 26 },
      ];

      for (const bay of wingBays) {
        for (let floor = 0; floor < 3; floor++) {
          const fy = bay.topY + floor * bay.rowH;
          drawBayFloor(bay.x + 2, fy + 4, bay.w - 6, bay.rowH - 2, true);
          rect(bay.x, fy, bay.w, 4, SALMON_MID);
          rect(bay.x, fy, bay.w, 1, SALMON_LIT);
          rect(bay.x, fy + 4, bay.w, 2, SALMON_DEEP);
        }
        rect(bay.x, bay.topY, 6, 110 - bay.topY, SALMON_MID);
        rect(bay.x, bay.topY, 2, 110 - bay.topY, SALMON_LIT);
        rect(bay.x + 5, bay.topY, 1, 110 - bay.topY, SALMON_SHADE);
      }
      rect(304, 32, 6, 78, SALMON_SHADE);

      // Rooftop penthouse canopy (level 4)
      rect(24, 4, 148, 8, STUCCO_LIT);
      rect(24, 12, 148, 4, STUCCO_DARK);
      rect(76, 16, 72, 10, STONE_DARK);
      rect(28, 16, 48, 22, STUCCO_MID);
      rect(32, 18, 12, 14, WINDOW_DARK);
      rect(28, 26, 140, 12, STUCCO_LIT);
      drawRailing(30, 20, 38, 6);
      drawRailing(76, 22, 68, 4);

      // 2nd & 3rd floor chamfered corner balconies
      const floors = [
        { y: 38, h: 34 },
        { y: 72, h: 34 },
      ];

      for (const fl of floors) {
        drawBayFloor(28, fl.y + 4, 48, fl.h - 4, true);
        rect(24, fl.y, 52, 4, SALMON_MID);
        rect(24, fl.y, 52, 1, SALMON_LIT);

        rect(82, fl.y + 4, 80, fl.h - 4, STUCCO_MID);
        rect(82, fl.y + 4, 80, 3, STUCCO_DARK);
        rect(104, fl.y + 10, 10, 16, WINDOW_DARK);
        rect(105, fl.y + 11, 3, 12, WINDOW_GLINT);
        rect(126, fl.y + 10, 10, 16, WINDOW_DARK);
        rect(127, fl.y + 11, 3, 12, WINDOW_GLINT);

        rect(82, fl.y + fl.h - 9, 80, 9, STUCCO_LIT);
        drawRailing(86, fl.y + fl.h - 14, 72, 5);

        rect(76, fl.y, 94, 4, SALMON_MID);
        rect(76, fl.y, 94, 1, SALMON_LIT);
        rect(82, fl.y + 4, 80, 2, SALMON_DEEP);
      }

      // Main corner concrete columns
      rect(24, 14, 8, 96, SALMON_MID);
      rect(24, 14, 3, 96, SALMON_LIT);
      rect(31, 14, 1, 96, SALMON_SHADE);

      rect(72, 14, 12, 96, SALMON_MID);
      rect(72, 14, 4, 96, SALMON_SHADE);
      rect(80, 14, 4, 96, SALMON_LIT);

      rect(160, 14, 12, 96, SALMON_MID);
      rect(160, 14, 5, 96, SALMON_LIT);
      rect(169, 14, 3, 96, SALMON_SHADE);

      // 2nd Floor Signature Signboard with festive gold trim
      rect(85, 92, 74, 11, INK);
      rect(86, 93, 72, 9, STUCCO_LIT);
      rect(86, 93, 72, 1, YELLOW_MID);
      rect(86, 101, 72, 1, YELLOW_MID);
      drawText("PHOTOCOPY 115", 93, 95, SIGN_RED, 3);

      // Subtle corner cast shadows
      rect(70, 42, 2, 26, SALMON_DEEP);
      rect(70, 76, 2, 26, SALMON_DEEP);

      // Swaying red lanterns strung across upper balconies
      const swayTick = prefersReducedMotion ? 0 : Math.floor(tick / 3);
      const pulseTick = prefersReducedMotion ? 0 : Math.floor(tick / 5);
      BALCONY_LANTERN_XS.forEach((lx, idx) => {
        const sway = prefersReducedMotion
          ? 0
          : SWAY_STEPS[(swayTick + idx) % SWAY_STEPS.length];
        const pulse = (pulseTick + idx) % 3 === 0;
        drawLantern(lx, 54, true, sway, pulse);
      });

      // --- PLANE 3: GROUND FLOOR SHOPFRONT, CÂU ĐỐI ĐỎ & FESTIVE AWNING ---
      rect(24, 120, 286, 28, STONE_DARK);
      rect(78, 120, 18, 28, GRANITE_MID);
      rect(78, 120, 4, 28, GRANITE_LIT);
      rect(152, 120, 18, 28, GRANITE_MID);
      rect(152, 120, 4, 28, GRANITE_LIT);
      rect(24, 143, 286, 5, STUCCO_SHADE);

      // Vertical Câu Đối Đỏ on left & right granite entrance pillars
      drawCouplet(82, 122);
      drawCouplet(157, 122);

      // Main doorway (x=96..152, y=120..145)
      if (isOpen) {
        rect(96, 120, 56, 25, "#3B241E");
        rect(104, 122, 28, 14, "#6E472D");
        rect(112, 124, 16, 8, YELLOW_LIT);
        // Festive Bánh Chưng stacked near warm shop counter
        drawBanhChung(111, 136, 8);
        drawBanhChung(120, 138, 6);
        // Copier cyan scan pulse
        const flashPhase = tick % 36;
        if (flashPhase < 12) {
          rect(130, 131, 14, 5, COPIER_CYAN);
          rect(132, 132, 10, 3, SCAN_BRIGHT);
          rect(126, 144, 22, 4, "#7DD3FC");
        }
        rect(96, 120, 5, 25, GATE_METAL);
        rect(147, 120, 5, 25, GATE_METAL);
      } else {
        rect(96, 120, 56, 25, GATE_METAL);
        for (let gx = 98; gx < 151; gx += 4) {
          rect(gx, 120, 1, 25, INK);
        }
      }

      // Right bays closed/shaded shopfronts
      rect(170, 120, 140, 26, "#362724");
      for (let gx = 282; gx < 308; gx += 3) {
        rect(gx, 120, 1, 25, GATE_METAL);
      }

      // Festive Tết Striped Red/Gold/Cream Awning (y=106..118)
      for (let ax = 20; ax < 76; ax += 6) {
        rect(ax, 108, 3, 9, ax % 12 === 0 ? AWNING_RED : AWNING_CREAM);
        rect(ax + 3, 108, 3, 9, ax % 12 === 0 ? AWNING_RED_DK : YELLOW_MID);
      }
      for (let ax = 76; ax < 180; ax += 6) {
        const alt = ((ax - 76) / 6) % 2 === 0;
        rect(ax, 106, 2, 11, alt ? AWNING_RED_LIT : AWNING_CREAM);
        rect(ax + 2, 106, 2, 11, alt ? AWNING_RED : YELLOW_MID);
        rect(ax + 4, 106, 2, 11, alt ? AWNING_RED_DK : AWNING_CREAM);
      }
      rect(180, 108, 132, 9, AWNING_TAN);
      rect(180, 108, 132, 2, STUCCO_MID);
      // Red festive accent ribbon on right awning
      rect(180, 114, 132, 3, AWNING_RED);

      // Gold valance trim (y=117..118) + scalloped fringe (y=119..120)
      const breezeShift = prefersReducedMotion ? 0 : Math.floor((tick % 24) / 12);
      rect(20, 117, 292, 2, YELLOW_MID);
      for (let vx = 20; vx < 312; vx += 4) {
        const drop = (vx + breezeShift * 2) % 8 === 0 ? 2 : 1;
        rect(vx, 119, 3, drop, vx % 8 === 0 ? YELLOW_LIT : AWNING_RED);
      }

      // Swaying red lanterns hanging under the awning
      AWNING_LANTERN_XS.forEach((lx, idx) => {
        const sway = prefersReducedMotion
          ? 0
          : SWAY_STEPS[(swayTick + idx * 2) % SWAY_STEPS.length];
        const pulse = (pulseTick + idx) % 2 === 0;
        drawLantern(lx, 118, false, sway, pulse);
      });

      // Potted Hoa Mai Vàng flanking the corner entrance
      drawPottedMaiLeft(tick);
      drawPottedMaiRight(tick);

      // --- PLANE 4: STREET, PARKED SUV, UTILITY POLE & WIRES, FESTIVE SCOOTER ---
      rect(0, 148, W, 20, ROAD_LIT);
      rect(0, 146, W, 3, ROAD_MID);
      rect(168, 148, 142, 7, ROAD_SHADE);

      // Parked Champagne-Silver SUV under right awning
      rect(182, 147, 94, 4, ROAD_SHADE);
      rect(192, 143, 10, 8, TIRE_INK);
      rect(195, 145, 4, 4, SUV_LIT);
      rect(228, 143, 12, 8, TIRE_INK);
      rect(231, 145, 6, 4, SUV_LIT);
      rect(260, 140, 10, 7, TIRE_INK);
      rect(263, 142, 4, 3, SUV_LIT);

      rect(186, 134, 86, 12, SUV_MID);
      rect(186, 134, 42, 5, SUV_LIT);
      rect(206, 126, 62, 9, SUV_LIT);
      rect(210, 124, 52, 2, SUV_SHADE);
      rect(206, 127, 22, 6, "#2C353D");
      rect(232, 127, 15, 6, "#2C353D");
      rect(250, 127, 14, 6, "#2C353D");
      rect(208, 128, 8, 2, WINDOW_GLINT);
      rect(186, 136, 6, 3, STUCCO_LIT);
      rect(216, 136, 7, 3, STUCCO_LIT);
      rect(194, 137, 18, 4, SUV_SHADE);
      rect(198, 142, 10, 3, STUCCO_LIT);

      // Concrete Utility Pole & connected 1px overhead cables
      rect(146, 60, 4, 92, "#B7B0A1");
      rect(149, 60, 1, 92, "#7C7569");
      rect(144, 68, 8, 3, INK);
      rect(145, 102, 6, 4, STUCCO_LIT);
      rect(146, 103, 4, 1, SIGN_RED);

      line(0, 56, 147, 68, INK);
      line(0, 62, 147, 73, INK);
      line(148, 68, 384, 96, INK);
      line(148, 73, 384, 102, INK);

      // Animated Passing Scooter Rider in festive red jacket carrying a Hoa Mai branch
      const rx = prefersReducedMotion
        ? 312
        : Math.round(W + 24 - ((tick * 2) % (W + 64)));
      const bob = prefersReducedMotion ? 0 : Math.floor(tick / 4) % 2;
      if (rx > -36 && rx < W + 24) {
        rect(rx - 2, 161, 28, 3, ROAD_SHADE);
        // Wheels
        rect(rx, 155, 7, 7, TIRE_INK);
        rect(rx + 2, 157, 3, 3, SUV_LIT);
        rect(rx + 15, 155, 7, 7, TIRE_INK);
        rect(rx + 17, 157, 3, 3, SUV_LIT);
        // Scooter chassis
        rect(rx + 3, 151 + bob, 16, 5, "#4E433B");
        rect(rx + 16, 143 + bob, 3, 12, "#786C65");
        rect(rx + 15, 143 + bob, 4, 2, YELLOW_LIT);
        // Rear Hoa Mai branch strapped behind rider (riding left -> branch trails on right side!)
        line(rx + 20, 151 + bob, rx + 26, 142 + bob, BARK_BROWN);
        drawMaiBlossom(rx + 23, 141 + bob);
        drawMaiBlossom(rx + 20, 144 + bob);
        drawMaiBlossom(rx + 25, 145 + bob);
        // Rider legs + festive red jacket + warm gold-accent helmet
        rect(rx + 9, 150 + bob, 5, 6, INK);
        rect(rx + 7, 142 + bob, 8, 9, RIDER_JACKET);
        rect(rx + 7, 142 + bob, 2, 9, RIDER_JACKET_DK);
        rect(rx + 10, 144 + bob, 1, 5, YELLOW_MID); // festive gold button placket
        rect(rx + 12, 144 + bob, 4, 3, RIDER_JACKET);
        rect(rx + 7, 136 + bob, 6, 5, YELLOW_MID); // lucky gold helmet
        rect(rx + 8, 137 + bob, 3, 2, YELLOW_LIT);
      }

      // Deterministic drifting 2x2 golden Hoa Mai petals in the spring breeze
      const petalTick = prefersReducedMotion ? 0 : Math.floor(tick / 2);
      for (const p of PETAL_SEEDS) {
        const py = (p.y + petalTick + p.phase) % 154;
        const px =
          (p.x +
            PETAL_DRIFT_X[Math.floor((petalTick + p.phase) / 3) % PETAL_DRIFT_X.length] +
            W) %
          W;
        rect(px, py, 2, 2, MAI_MID);
        rect(px, py, 1, 1, MAI_LIT);
      }
    }

    renderScene(42);
    if (prefersReducedMotion) {
      return;
    }

    let rafId = 0;
    let tick = 42;
    let lastTime = 0;
    const STEP_MS = 1000 / 12;

    const loop = (now: number) => {
      if (now - lastTime >= STEP_MS) {
        lastTime = now;
        tick = (tick + 1) % 1920;
        renderScene(tick);
      }
      rafId = window.requestAnimationFrame(loop);
    };

    rafId = window.requestAnimationFrame(loop);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [isOpen]);

  return (
    <section className="pixel-card tet-step-in overflow-hidden p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#291B16] bg-[#B9231B] px-3 py-1.5 text-xs text-[#FFFCF2]">
        <div className="flex items-center gap-2">
          <PixelLanternIcon size={14} className="tet-lantern-sway" />
          <span
            className={`inline-block h-2.5 w-2.5 border border-[#291B16] ${
              isOpen ? "bg-[#FFC83D]" : "bg-[#FFEDAB]"
            }`}
          />
          <span className="font-mono text-[11px] font-bold tracking-wider text-[#FFFCF2]">
            {shopName.toUpperCase()} · TẾT 2027
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 border-2 border-[#FFC83D] bg-[#861B16] px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider text-[#FFC83D]">
            <PixelMaiIcon size={11} className="tet-mai-twinkle" />
            <span>XUÂN ĐINH MÙI · 2027</span>
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12">
        <div className="flex flex-col justify-end bg-[#78CFF2] md:col-span-6 lg:col-span-5">
          <canvas
            ref={canvasRef}
            width={W}
            height={H}
            aria-label="Minh họa pixel toà nhà Photocopy 115 trang trí Tết Nguyên Đán với hoa mai vàng, đèn lồng đỏ và câu đối"
            className="pixelated block aspect-[384/168] w-full"
          />
        </div>

        <div className="flex flex-col justify-between gap-3 border-t-2 border-[#291B16] bg-[#FFFCF2] p-4 md:col-span-6 md:border-t-0 md:border-l-2 lg:col-span-7 sm:p-5">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="pixel-signboard px-2.5 py-1 font-pixel text-sm font-bold sm:text-base">
                {shopName.toUpperCase()}
              </span>
              <span
                className={`border-2 px-2 py-0.5 font-mono text-[11px] font-bold ${
                  isOpen
                    ? "border-[#176347] bg-[#D6EED9] text-[#104632]"
                    : "border-[#984500] bg-[#FFEDAB] text-[#875500]"
                }`}
              >
                {isOpen ? "KHAI XUÂN MỞ CỬA · LẤY NGAY" : "TẠM NGHỈ · NHẬN ĐƠN"}
              </span>
            </div>

            <p className="mt-3 text-sm leading-relaxed text-[#291B16]">
              Chúc mừng năm mới Đinh Mùi 2027 — gửi file PDF, Word, Excel hoặc
              gộp nhiều ảnh từ điện thoại, xem trước cuốn in 3D, báo giá tức thì
              và nhận mã lấy đơn tại quầy không cần chờ đợi.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 border-t-2 border-dashed border-[#291B16]/25 pt-3 text-xs sm:grid-cols-4">
            <div className="border-2 border-[#291B16] bg-[#FFD9CB]/70 px-2.5 py-1.5">
              <p className="font-mono text-[10px] font-bold text-[#861B16]">
                KHỔ GIẤY
              </p>
              <p className="font-mono font-bold text-[#291B16]">A4 · A3 · A5</p>
            </div>
            <div className="border-2 border-[#291B16] bg-[#D6EED9]/80 px-2.5 py-1.5">
              <p className="font-mono text-[10px] font-bold text-[#104632]">
                CHẤT LƯỢNG
              </p>
              <p className="font-mono font-bold text-[#291B16]">Đen trắng · Màu</p>
            </div>
            <div className="border-2 border-[#291B16] bg-[#FFEDAB] px-2.5 py-1.5">
              <p className="font-mono text-[10px] font-bold text-[#875500]">
                ĐÓNG CUỐN
              </p>
              <p className="font-mono font-bold text-[#291B16]">Bìa · Lò xo</p>
            </div>
            <div className="border-2 border-[#291B16] bg-[#FFF3D9] px-2.5 py-1.5">
              <p className="font-mono text-[10px] font-bold text-[#685046]">
                THANH TOÁN
              </p>
              <p className="font-mono font-bold text-[#291B16]">Tiền mặt · QR</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
