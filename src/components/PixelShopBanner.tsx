"use client";

import { useEffect, useRef } from "react";

/**
 * Pixel-art scene of the real Photocopy 115 4-story corner building,
 * decomposed from the user's photo via pixelcore's methodology:
 *   PLANE 1: Sunlit sky, far cream neighbor houses & left foliage
 *   PLANE 2: 4-story chamfered salmon-peach corner tower + 3-bay receding pergola wing + "PHOTOCOPY 115" signboard
 *   PLANE 3: Ground-floor striped blue/yellow corner awning, A0/A1/A2 granite pillars, open copier doorway or gate
 *   PLANE 4: Parked silver SUV, concrete utility pole + 1px connected overhead wires, animated scooter rider
 */

const W = 384;
const H = 168;

// Architectural palette ramps extracted directly from the building photo
const SKY_TOP = "#CFE6F5";
const SKY_MID = "#E1EFF7";
const SKY_LOW = "#F0F5F2";

const SALMON_LIT = "#F6B89F";
const SALMON_MID = "#E2957B";
const SALMON_SHADE = "#B8664E";
const SALMON_DEEP = "#733526";

const STUCCO_LIT = "#FFFDF8";
const STUCCO_MID = "#F2E9D9";
const STUCCO_SHADE = "#D6C9B4";
const STUCCO_DARK = "#9E907D";

const YELLOW_LIT = "#F5DF92";
const YELLOW_MID = "#E5BC4E";
const YELLOW_SHADE = "#B58B24";

const AWNING_BLUE_DK = "#2B5B84";
const AWNING_BLUE = "#4E7FA6";
const AWNING_STRIPE = "#E6F0F5";
const AWNING_TAN = "#C4B497";

const SIGN_RED = "#C82829";
const WINDOW_DARK = "#472B22";
const WINDOW_GLINT = "#9BB4C4";
const STONE_DARK = "#463936";
const GRANITE_LIT = "#B4AE9F";
const GRANITE_MID = "#8D8779";
const GATE_METAL = "#6B675E";

const TREE_DK = "#2F4A28";
const TREE_MID = "#4B7039";
const TREE_LIT = "#769952";

const SUV_LIT = "#D9D2C5";
const SUV_MID = "#A69E8E";
const SUV_SHADE = "#6B6357";
const TIRE_INK = "#1E1918";

const ROAD_LIT = "#99876E";
const ROAD_MID = "#7D6D58";
const ROAD_SHADE = "#594D3E";

const COPIER_CYAN = "#38BDF8";
const SCAN_BRIGHT = "#BAE6FD";
const SCOOTER_BLUE = "#2563EB";
const INK = "#241917";

// 3x5 pixel bitmap glyphs for signboard ("PHOTOCOPY 115") & pillar stencils ("A0 A1 A2")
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
      // Recessed cream wall
      rect(x, y, w, h, STUCCO_SHADE);
      // Dark interior soffit cast from lintel above
      rect(x, y, w, 4, SALMON_DEEP);
      if (hasWindow) {
        rect(x + 4, y + 5, w - 9, h - 12, WINDOW_DARK);
        rect(x + 5, y + 6, 3, h - 15, WINDOW_GLINT);
      }
      // Balcony parapet + railing at bottom of bay
      rect(x, y + h - 7, w, 7, STUCCO_LIT);
      rect(x, y + h - 7, w, 1, YELLOW_LIT);
      drawRailing(x + 2, y + h - 11, w - 4, 4);
    }

    function renderScene(tick: number) {
      // --- PLANE 1: SKY & DISTANT NEIGHBORS ---
      rect(0, 0, W, 62, SKY_TOP);
      rect(0, 62, W, 44, SKY_MID);
      rect(0, 106, W, 38, SKY_LOW);

      // Left neighboring building shadow edge & tree canopy
      rect(0, 26, 26, 86, STUCCO_SHADE);
      rect(0, 74, 24, 34, WINDOW_DARK);
      rect(4, 78, 12, 22, STUCCO_MID); // far left poster shape
      rect(0, 0, 26, 32, TREE_DK);
      rect(2, 2, 20, 22, TREE_MID);
      rect(6, 4, 14, 12, TREE_LIT);

      // Right cream neighbor house (stepped lower wing matching photo)
      rect(310, 44, 74, 98, STUCCO_MID);
      rect(310, 44, 74, 4, STUCCO_LIT);
      rect(342, 32, 42, 16, STUCCO_SHADE);
      rect(346, 30, 34, 3, SALMON_SHADE);
      // Neighbor windows & green/blue mini stalls
      for (let fy = 52; fy <= 98; fy += 24) {
        rect(316, fy, 16, 13, WINDOW_DARK);
        rect(316, fy + 14, 30, 6, STUCCO_LIT);
        rect(352, fy + 4, 20, 10, WINDOW_DARK);
      }
      rect(322, 82, 22, 8, "#3B82F6"); // neighbor blue sign
      rect(334, 120, 34, 8, "#16A34A"); // street cart umbrella green
      rect(348, 128, 8, 16, STUCCO_DARK);

      // --- PLANE 2: 4-STORY CORNER BUILDING ---
      // 2A. Right receding 3-bay pergola/balcony wing (x=172..310)
      const wingBays = [
        { x: 172, w: 46, topY: 16, rowH: 30 },
        { x: 218, w: 44, topY: 24, rowH: 28 },
        { x: 262, w: 48, topY: 32, rowH: 26 },
      ];

      for (const bay of wingBays) {
        // Side interior bay wall & 3 stories
        for (let floor = 0; floor < 3; floor++) {
          const fy = bay.topY + floor * bay.rowH;
          drawBayFloor(bay.x + 2, fy + 4, bay.w - 6, bay.rowH - 2, true);
          // Horizontal salmon beam + soffit
          rect(bay.x, fy, bay.w, 4, SALMON_MID);
          rect(bay.x, fy, bay.w, 1, SALMON_LIT);
          rect(bay.x, fy + 4, bay.w, 2, SALMON_DEEP);
        }
        // Vertical salmon pier
        rect(bay.x, bay.topY, 6, 110 - bay.topY, SALMON_MID);
        rect(bay.x, bay.topY, 2, 110 - bay.topY, SALMON_LIT);
        rect(bay.x + 5, bay.topY, 1, 110 - bay.topY, SALMON_SHADE);
      }
      // End right frame column
      rect(304, 32, 6, 78, SALMON_SHADE);

      // 2B. Left & Center Chamfered Corner Tower (x=24..172)
      // Rooftop penthouse canopy (level 4)
      rect(24, 4, 148, 8, STUCCO_LIT);
      rect(24, 12, 148, 4, STUCCO_DARK);
      // Penthouse stone accent & top balcony
      rect(76, 16, 72, 10, STONE_DARK);
      rect(28, 16, 48, 22, STUCCO_MID);
      rect(32, 18, 12, 14, WINDOW_DARK);
      rect(28, 26, 140, 12, STUCCO_LIT);
      drawRailing(30, 20, 38, 6);
      drawRailing(76, 22, 68, 4);

      // Vertical corner salmon piers (left x=24, center chamfer x=76, right corner x=162)
      // Stacked 2nd & 3rd floor chamfered center balconies
      const floors = [
        { y: 38, h: 34 }, // 3rd floor
        { y: 72, h: 34 }, // 2nd floor (with PHOTOCOPY 115 sign)
      ];

      for (const fl of floors) {
        // Left chamfered side bay (x=28..76)
        drawBayFloor(28, fl.y + 4, 48, fl.h - 4, true);
        rect(24, fl.y, 52, 4, SALMON_MID);
        rect(24, fl.y, 52, 1, SALMON_LIT);

        // Front main balcony bay (x=82..162)
        rect(82, fl.y + 4, 80, fl.h - 4, STUCCO_MID);
        rect(82, fl.y + 4, 80, 3, STUCCO_DARK); // ceiling overhang shadow
        // Two tall vertical windows matching photo
        rect(104, fl.y + 10, 10, 16, WINDOW_DARK);
        rect(105, fl.y + 11, 3, 12, WINDOW_GLINT);
        rect(126, fl.y + 10, 10, 16, WINDOW_DARK);
        rect(127, fl.y + 11, 3, 12, WINDOW_GLINT);

        // White parapet + railing
        rect(82, fl.y + fl.h - 9, 80, 9, STUCCO_LIT);
        drawRailing(86, fl.y + fl.h - 14, 72, 5);

        // Top horizontal salmon beam across corner tower
        rect(76, fl.y, 94, 4, SALMON_MID);
        rect(76, fl.y, 94, 1, SALMON_LIT);
        rect(82, fl.y + 4, 80, 2, SALMON_DEEP);
      }

      // Main Salmon-Peach Concrete Columns spanning Floors 1–4
      // Left outer column
      rect(24, 14, 8, 96, SALMON_MID);
      rect(24, 14, 3, 96, SALMON_LIT);
      rect(31, 14, 1, 96, SALMON_SHADE);
      // Chamfer corner column (strong lit edge on right, shade on left just like photo afternoon sun)
      rect(72, 14, 12, 96, SALMON_MID);
      rect(72, 14, 4, 96, SALMON_SHADE);
      rect(80, 14, 4, 96, SALMON_LIT);
      // Right corner tower column
      rect(160, 14, 12, 96, SALMON_MID);
      rect(160, 14, 5, 96, SALMON_LIT);
      rect(169, 14, 3, 96, SALMON_SHADE);

      // 2nd Floor Signature Signboard: WHITE PLAQUE + VERMILION "PHOTOCOPY 115"
      rect(85, 92, 74, 11, INK);
      rect(86, 93, 72, 9, STUCCO_LIT);
      drawText("PHOTOCOPY 115", 93, 95, SIGN_RED, 3);

      // Subtle cast shadows on corner walls from balcony geometry
      rect(70, 42, 2, 26, SALMON_DEEP);
      rect(70, 76, 2, 26, SALMON_DEEP);

      // --- PLANE 3: GROUND FLOOR SHOPFRONT & STRIPED AWNING ---
      // Granite entrance pillars & side piers
      rect(24, 120, 286, 28, STONE_DARK); // deep shopfront interior backdrop
      rect(78, 120, 18, 28, GRANITE_MID);
      rect(78, 120, 4, 28, GRANITE_LIT);
      rect(152, 120, 18, 28, GRANITE_MID);
      rect(152, 120, 4, 28, GRANITE_LIT);
      rect(24, 143, 286, 5, STUCCO_SHADE); // concrete step curb

      // Red "115" & vertical "A0 A1 A2" stencils on left & right granite pillars
      drawText("115", 82, 122, SIGN_RED);
      drawText("A0", 81, 129, SIGN_RED);
      drawText("A1", 81, 136, SIGN_RED);
      drawText("115", 155, 122, SIGN_RED);
      drawText("A0", 156, 129, SIGN_RED);
      drawText("A1", 156, 136, SIGN_RED);
      drawText("A2", 156, 142, STUCCO_LIT);

      // Main doorway (x=96..152, y=120..146)
      if (isOpen) {
        // Warm lit shop interior
        rect(96, 120, 56, 25, "#3B2820");
        rect(104, 122, 28, 14, "#6E4B32");
        rect(112, 124, 16, 8, YELLOW_LIT); // warm shop counter glow
        // Copier scan pulse flashing subtly at ground counter
        const flashPhase = tick % 36;
        if (flashPhase < 12) {
          rect(108, 131, 18, 5, COPIER_CYAN);
          rect(111, 132, 12, 3, SCAN_BRIGHT);
          // Cyan floor spill
          rect(104, 144, 34, 4, "#7DD3FC");
        }
        // Accordion gates folded cleanly at doorway edges
        rect(96, 120, 5, 25, GATE_METAL);
        rect(147, 120, 5, 25, GATE_METAL);
      } else {
        // Closed accordion iron gate
        rect(96, 120, 56, 25, GATE_METAL);
        for (let gx = 98; gx < 151; gx += 4) {
          rect(gx, 120, 1, 25, INK);
        }
      }

      // Right bays closed/shaded shopfronts
      rect(170, 120, 140, 26, "#362B28");
      for (let gx = 282; gx < 308; gx += 3) {
        rect(gx, 120, 1, 25, GATE_METAL);
      }

      // Striped blue & white awnings (left & center) + tan awning (right)
      // Left side striped awning
      for (let ax = 20; ax < 76; ax += 4) {
        rect(
          ax,
          108,
          2,
          11,
          ax % 8 === 0 ? AWNING_BLUE : AWNING_STRIPE,
        );
      }
      // Front corner striped blue/white awning (x=76..180)
      for (let ax = 76; ax < 180; ax += 4) {
        rect(
          ax,
          106,
          2,
          12,
          (ax - 76) % 8 === 0 ? AWNING_BLUE : AWNING_STRIPE,
        );
        rect(
          ax + 2,
          106,
          2,
          12,
          (ax - 76) % 8 === 0 ? AWNING_STRIPE : AWNING_BLUE_DK,
        );
      }
      // Right tan awning (x=180..312)
      rect(180, 108, 132, 10, AWNING_TAN);
      rect(180, 108, 132, 2, STUCCO_MID);

      // Scalloped Butter-Yellow Valance along entire awning bottom edge
      const breezeShift = prefersReducedMotion ? 0 : Math.floor((tick % 32) / 16);
      rect(20, 118, 292, 2, YELLOW_MID);
      for (let vx = 20; vx < 312; vx += 4) {
        const drop = ((vx + breezeShift * 2) % 8 === 0) ? 2 : 1;
        rect(vx, 120, 3, drop, YELLOW_LIT);
      }

      // --- PLANE 4: STREET, UTILITY POLE & WIRES, PARKED SUV, PASSING SCOOTER ---
      // Asphalt road with warm diagonal building shadow
      rect(0, 148, W, 20, ROAD_LIT);
      rect(0, 146, W, 3, ROAD_MID);
      rect(168, 148, 142, 7, ROAD_SHADE);

      // Parked Champagne-Silver SUV under right awning (x=184..276, y=126..151)
      // Shadow underneath SUV
      rect(182, 147, 94, 4, ROAD_SHADE);
      // Wheels
      rect(192, 143, 10, 8, TIRE_INK);
      rect(195, 145, 4, 4, SUV_LIT);
      rect(228, 143, 12, 8, TIRE_INK);
      rect(231, 145, 6, 4, SUV_LIT);
      rect(260, 140, 10, 7, TIRE_INK);
      rect(263, 142, 4, 3, SUV_LIT);
      // Cabin & body
      rect(186, 134, 86, 12, SUV_MID);
      rect(186, 134, 42, 5, SUV_LIT); // hood & upper fender highlight
      rect(206, 126, 62, 9, SUV_LIT);
      rect(210, 124, 52, 2, SUV_SHADE); // roof rack
      // Windshield & side glass
      rect(206, 127, 22, 6, "#2C353D");
      rect(232, 127, 15, 6, "#2C353D");
      rect(250, 127, 14, 6, "#2C353D");
      rect(208, 128, 8, 2, WINDOW_GLINT);
      // Headlights & chrome grille
      rect(186, 136, 6, 3, STUCCO_LIT);
      rect(216, 136, 7, 3, STUCCO_LIT);
      rect(194, 137, 18, 4, SUV_SHADE);
      rect(198, 142, 10, 3, STUCCO_LIT); // license plate

      // Concrete Utility Pole crossing cleanly near right side of signboard (x=145..149)
      rect(146, 60, 4, 92, "#B7B1A2");
      rect(149, 60, 1, 92, "#7C766A");
      rect(144, 68, 8, 3, INK); // transformer bracket
      rect(145, 102, 6, 4, STUCCO_LIT); // small white notice paper on pole
      rect(146, 103, 4, 1, SIGN_RED);

      // Connected 1px overhead utility cables (pixelcore Law: 1px continuous curves/lines)
      line(0, 56, 147, 68, INK);
      line(0, 62, 147, 73, INK);
      line(148, 68, 384, 96, INK);
      line(148, 73, 384, 102, INK);

      // Animated Passing Scooter Rider (white shirt, blue helmet) on foreground road
      const riderCycle = prefersReducedMotion ? 44 : (tick * 2) % (W + 64);
      const rx = Math.round(W + 24 - riderCycle); // riding right -> left like photo
      const bob = prefersReducedMotion ? 0 : (Math.floor(tick / 4) % 2);
      if (rx > -36 && rx < W + 24) {
        // Road shadow under scooter
        rect(rx - 2, 161, 24, 3, ROAD_SHADE);
        // Rear & front wheels
        rect(rx, 155, 7, 7, TIRE_INK);
        rect(rx + 2, 157, 3, 3, SUV_LIT);
        rect(rx + 15, 155, 7, 7, TIRE_INK);
        rect(rx + 17, 157, 3, 3, SUV_LIT);
        // Scooter chassis
        rect(rx + 3, 151 + bob, 16, 5, "#4E473E");
        rect(rx + 16, 143 + bob, 3, 12, "#78716C");
        rect(rx + 15, 143 + bob, 4, 2, STUCCO_LIT); // headlight
        // Rider legs + white shirt + blue helmet
        rect(rx + 9, 150 + bob, 5, 6, INK);
        rect(rx + 7, 142 + bob, 7, 9, STUCCO_LIT); // white shirt
        rect(rx + 12, 144 + bob, 4, 3, STUCCO_SHADE); // arm reaching handlebar
        rect(rx + 7, 136 + bob, 6, 5, SCOOTER_BLUE); // blue helmet
        rect(rx + 8, 137 + bob, 3, 2, WINDOW_GLINT);
      }
    }

    renderScene(20);
    if (prefersReducedMotion) {
      return;
    }

    let rafId = 0;
    let tick = 20;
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
    <section className="pixel-card overflow-hidden p-0">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#241917] bg-[#E89B81] px-3 py-1.5 text-xs text-[#241917]">
        <div className="flex items-center gap-2">
          <span
            className={`inline-block h-2.5 w-2.5 border border-[#241917] ${
              isOpen ? "bg-[#4ADE80]" : "bg-[#FBBF24]"
            }`}
          />
          <span className="font-pixel text-[11px] font-bold tracking-wide text-[#241917]">
            {shopName.toUpperCase()} · MẶT TIỀN QUẦY IN
          </span>
        </div>
        <span className="border-2 border-[#241917] bg-[#FFFDF8] px-2 py-0.5 font-mono text-[10px] font-bold text-[#C82829]">
          A0 · A1 · A2 · ĐÓNG CUỐN
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12">
        <div className="bg-[#CFE6F5] md:col-span-6 lg:col-span-5">
          <canvas
            ref={canvasRef}
            width={W}
            height={H}
            aria-label="Minh họa pixel toà nhà Photocopy 115"
            className="pixelated block aspect-[384/168] w-full"
          />
        </div>

        <div className="flex flex-col justify-between gap-3 border-t-2 border-[#241917] bg-[#FFFDF8] p-4 md:col-span-6 md:border-t-0 md:border-l-2 lg:col-span-7 sm:p-5">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="pixel-signboard px-2.5 py-1 font-pixel text-sm font-bold text-[#C82829] sm:text-base">
                {shopName.toUpperCase()}
              </span>
              <span
                className={`border-2 px-2 py-0.5 font-mono text-[11px] font-bold ${
                  isOpen
                    ? "border-[#15803D] bg-[#DCFCE7] text-[#14532D]"
                    : "border-[#B45309] bg-[#FEF3C7] text-[#92400E]"
                }`}
              >
                {isOpen ? "CỬA MỞ · LẤY NGAY" : "TẠM NGHỈ · NHẬN ĐƠN"}
              </span>
            </div>

            <p className="mt-3 text-sm leading-relaxed text-[#241917]">
              Gửi file PDF, Word, Excel hoặc gộp nhiều ảnh từ điện thoại — xem
              trước cuốn in 3D, báo giá tức thì và nhận mã lấy đơn tại quầy không
              cần chờ đợi.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 border-t-2 border-dashed border-[#241917]/25 pt-3 text-xs sm:grid-cols-4">
            <div className="border-2 border-[#241917] bg-[#F7C4B0]/55 px-2.5 py-1.5">
              <p className="font-mono text-[10px] font-bold text-[#8F4633]">
                KHỔ GIẤY
              </p>
              <p className="font-mono font-bold text-[#241917]">A4 · A3 · A5</p>
            </div>
            <div className="border-2 border-[#241917] bg-[#E6F0F5] px-2.5 py-1.5">
              <p className="font-mono text-[10px] font-bold text-[#2B5B84]">
                CHẤT LƯỢNG
              </p>
              <p className="font-mono font-bold text-[#241917]">Đen trắng · Màu</p>
            </div>
            <div className="border-2 border-[#241917] bg-[#FEF3C7] px-2.5 py-1.5">
              <p className="font-mono text-[10px] font-bold text-[#92400E]">
                ĐÓNG CUỐN
              </p>
              <p className="font-mono font-bold text-[#241917]">Bìa · Lò xo</p>
            </div>
            <div className="border-2 border-[#241917] bg-[#F6EFE2] px-2.5 py-1.5">
              <p className="font-mono text-[10px] font-bold text-[#63534B]">
                THANH TOÁN
              </p>
              <p className="font-mono font-bold text-[#241917]">Tiền mặt · QR</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
