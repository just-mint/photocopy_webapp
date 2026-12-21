"use client";

import { ChevronLeft, ChevronRight, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three/webgpu";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  COVER_LABELS,
  FINISHING_LABELS,
  ORIENTATION_LABELS,
} from "@/domain/labels";
import { drawPageTexture, drawPaperEdgeTexture } from "./page-texture";
import {
  BOOKLET_PAPER_DIMENSIONS,
  getBookletCameraFraming,
} from "./orientation";
import { LazyPdfDocumentSession } from "./pdf-renderer";
import type { PrintPreviewSpec } from "./types";

const PAPER_DIMENSIONS = BOOKLET_PAPER_DIMENSIONS;

const TEXTURE_W = 512;
const TEXTURE_H = 724;
const FLIP_SEGMENTS_X = 24;
const MAX_IMAGE_CACHE = 12;

interface SheetFaceSpec {
  variant: "cover" | "page" | "blank";
  pageNumbers: number[];
  isClearPlastic?: boolean;
  label: string;
}

interface BookletSheet {
  front: SheetFaceSpec;
  back: SheetFaceSpec;
  thickness: number;
  isClearPlastic?: boolean;
}

function formatFaceLabel(pages: number[]): string {
  if (pages.length === 0) return "Mặt sau trắng";
  if (pages.length === 1) return `Trang ${pages[0]}`;
  return `Trang ${pages[0]}–${pages[1]}`;
}

function buildBookletSheets(spec: PrintPreviewSpec): {
  sheets: BookletSheet[];
  maxPageNumber: number;
} {
  const sheets: BookletSheet[] = [];

  if (spec.coverType !== "none") {
    if (spec.coverType === "clear_plastic") {
      sheets.push({
        front: {
          variant: "cover",
          pageNumbers: [],
          isClearPlastic: true,
          label: "Bìa kính",
        },
        back: {
          variant: "blank",
          pageNumbers: [],
          isClearPlastic: true,
          label: "Mặt sau bìa kính",
        },
        thickness: 0.008,
        isClearPlastic: true,
      });
    } else {
      sheets.push({
        front: {
          variant: "cover",
          pageNumbers: [],
          label: COVER_LABELS[spec.coverType],
        },
        back: {
          variant: "blank",
          pageNumbers: [],
          label: "Mặt trong bìa",
        },
        thickness: spec.coverType === "thick_cardstock" ? 0.022 : 0.014,
      });
    }
  }

  let basePages: number[];
  if (spec.selectedPages && spec.selectedPages.length > 0) {
    basePages = spec.selectedPages;
  } else {
    const faceCount =
      spec.sides === "duplex"
        ? Math.max(1, spec.physicalSheets) * 2
        : Math.max(1, spec.physicalSheets);
    const count = faceCount * spec.pagesPerSide;
    basePages = Array.from({ length: count }, (_, i) => i + 1);
  }

  const faces: number[][] = [];
  for (let i = 0; i < basePages.length; i += spec.pagesPerSide) {
    faces.push(basePages.slice(i, i + spec.pagesPerSide));
  }
  if (faces.length === 0) {
    faces.push([1]);
  }

  const rawPaperSheets: Array<{ front: number[]; back: number[] | null }> = [];
  if (spec.sides === "duplex") {
    for (let f = 0; f < faces.length; f += 2) {
      rawPaperSheets.push({
        front: faces[f],
        back: faces[f + 1] ?? null,
      });
    }
  } else {
    for (let f = 0; f < faces.length; f += 1) {
      rawPaperSheets.push({
        front: faces[f],
        back: null,
      });
    }
  }

  const paperCount = Math.max(1, rawPaperSheets.length);
  const stackTarget = Math.max(
    0.032,
    Math.min(0.42, Math.max(paperCount, spec.physicalSheets) * 0.006),
  );
  const perSheetThick = Math.max(0.0035, Math.min(0.048, stackTarget / paperCount));

  for (const raw of rawPaperSheets) {
    sheets.push({
      front: {
        variant: "page",
        pageNumbers: raw.front,
        label: formatFaceLabel(raw.front),
      },
      back: raw.back
        ? {
            variant: "page",
            pageNumbers: raw.back,
            label: formatFaceLabel(raw.back),
          }
        : {
            variant: "blank",
            pageNumbers: [],
            label: "Mặt sau trắng",
          },
      thickness: perSheetThick,
    });
  }

  const maxPageNumber =
    basePages.length > 0 ? basePages[basePages.length - 1] : 1;

  return { sheets, maxPageNumber };
}

function getPrimaryVisiblePage(
  sheets: BookletSheet[],
  turnedCount: number,
): { isCover: boolean; pageNumber: number | null; spreadNote: string } {
  if (sheets.length === 0) {
    return { isCover: false, pageNumber: 1, spreadNote: "Trang 1" };
  }

  if (turnedCount === 0 && sheets[0].front.variant === "cover") {
    return { isCover: true, pageNumber: null, spreadNote: sheets[0].front.label };
  }

  if (turnedCount >= sheets.length) {
    const lastBack = sheets[sheets.length - 1].back;
    return {
      isCover: false,
      pageNumber: lastBack.pageNumbers[0] ?? null,
      spreadNote: lastBack.label,
    };
  }

  const rightFront = sheets[turnedCount].front;
  const leftBack = turnedCount > 0 ? sheets[turnedCount - 1].back : null;
  const primary =
    rightFront.pageNumbers[0] ?? leftBack?.pageNumbers[0] ?? null;
  const note =
    leftBack && leftBack.variant === "page"
      ? `${leftBack.label} · ${rightFront.label}`
      : rightFront.label;

  return { isCover: false, pageNumber: primary, spreadNote: note };
}

function findSheetIndexForPage(
  sheets: BookletSheet[],
  targetPage: number,
): number {
  for (let i = 0; i < sheets.length; i++) {
    if (sheets[i].front.pageNumbers.includes(targetPage)) {
      return i;
    }
    if (sheets[i].back.pageNumbers.includes(targetPage)) {
      return i + 1;
    }
  }
  // Fallback: nearest page >= targetPage
  for (let i = 0; i < sheets.length; i++) {
    if (sheets[i].front.pageNumbers.some((p) => p >= targetPage)) {
      return i;
    }
    if (sheets[i].back.pageNumbers.some((p) => p >= targetPage)) {
      return i + 1;
    }
  }
  return Math.max(0, sheets.length - 1);
}

class LazyImageSession {
  private files: File[];
  private cache = new Map<number, { img: HTMLImageElement; url: string }>();
  private inFlight = new Map<number, Promise<HTMLImageElement | null>>();
  private disposed = false;

  constructor(files: File[]) {
    this.files = files;
  }

  getCachedImage(pageNumber: number): HTMLImageElement | null {
    const entry = this.cache.get(pageNumber);
    if (!entry) return null;
    this.cache.delete(pageNumber);
    this.cache.set(pageNumber, entry);
    return entry.img;
  }

  async loadImage(pageNumber: number): Promise<HTMLImageElement | null> {
    if (this.disposed) return null;
    const cached = this.getCachedImage(pageNumber);
    if (cached) return cached;

    const existing = this.inFlight.get(pageNumber);
    if (existing) return existing;

    const file = this.files[pageNumber - 1];
    if (!file) return null;
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".heic") || lower.endsWith(".heif")) {
      return null;
    }

    const promise = new Promise<HTMLImageElement | null>((resolve) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        if (this.disposed) {
          URL.revokeObjectURL(url);
          resolve(null);
          return;
        }
        this.cache.set(pageNumber, { img, url });
        while (this.cache.size > MAX_IMAGE_CACHE) {
          const oldest = this.cache.entries().next().value;
          if (!oldest) break;
          URL.revokeObjectURL(oldest[1].url);
          this.cache.delete(oldest[0]);
        }
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      img.src = url;
    }).finally(() => {
      this.inFlight.delete(pageNumber);
    });

    this.inFlight.set(pageNumber, promise);
    return promise;
  }

  dispose(): void {
    this.disposed = true;
    for (const entry of this.cache.values()) {
      URL.revokeObjectURL(entry.url);
    }
    this.cache.clear();
    this.inFlight.clear();
  }
}

interface CompactPagerBarProps {
  sheets: BookletSheet[];
  turnedCount: number;
  maxPageNumber: number;
  onPrev: () => void;
  onNext: () => void;
  onJumpToTurned: (next: number) => void;
}

function CompactPagerBar({
  sheets,
  turnedCount,
  maxPageNumber,
  onPrev,
  onNext,
  onJumpToTurned,
}: CompactPagerBarProps) {
  const visibleInfo = useMemo(
    () => getPrimaryVisiblePage(sheets, turnedCount),
    [sheets, turnedCount],
  );

  const [inputVal, setInputVal] = useState(
    visibleInfo.isCover
      ? "Bìa"
      : String(visibleInfo.pageNumber ?? 1),
  );

  useEffect(() => {
    setInputVal(
      visibleInfo.isCover
        ? "Bìa"
        : visibleInfo.pageNumber !== null
          ? String(visibleInfo.pageNumber)
          : "Sau",
    );
  }, [visibleInfo.isCover, visibleInfo.pageNumber]);

  function commitJump() {
    const trimmed = inputVal.trim();
    if (!trimmed) {
      setInputVal(
        visibleInfo.isCover
          ? "Bìa"
          : String(visibleInfo.pageNumber ?? 1),
      );
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(parsed) || parsed < 1) {
      if (trimmed === "0" && sheets[0]?.front.variant === "cover") {
        onJumpToTurned(0);
      } else {
        setInputVal(
          visibleInfo.isCover
            ? "Bìa"
            : String(visibleInfo.pageNumber ?? 1),
        );
      }
      return;
    }
    const clamped = Math.min(maxPageNumber, Math.max(1, parsed));
    const nextTurned = findSheetIndexForPage(sheets, clamped);
    onJumpToTurned(nextTurned);
  }

  return (
    <div className="mt-2.5 flex items-center justify-between gap-2 whitespace-nowrap border-2 border-[#291B16] bg-[#FFF3D9] px-2 py-1.5 shadow-[2px_2px_0px_#291B16]">
      <button
        type="button"
        onClick={onPrev}
        disabled={turnedCount <= 0}
        aria-label="Trang trước"
        title="Trang trước"
        className="pixel-btn-sm inline-flex h-7 w-7 shrink-0 items-center justify-center bg-[#FFFCF2] text-[#291B16] hover:bg-[#D6EED9] disabled:cursor-not-allowed disabled:opacity-40"
      >
        <ChevronLeft className="h-4 w-4" />
      </button>

      <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-[#291B16]">
        <span>{visibleInfo.isCover ? "Bìa" : "Trang"}</span>
        <input
          type="text"
          inputMode="numeric"
          aria-label="Nhập số trang để chuyển nhanh"
          value={inputVal}
          onChange={(e) => setInputVal(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={commitJump}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitJump();
              e.currentTarget.blur();
            }
          }}
          className="pixel-inset h-7 w-12 px-1.5 text-center font-mono text-xs font-bold text-[#176347] tabular-nums focus:outline-none"
        />
        <span className="font-mono text-xs font-semibold text-[#685046] tabular-nums">
          / {maxPageNumber}
        </span>
      </div>

      <button
        type="button"
        onClick={onNext}
        disabled={turnedCount >= sheets.length}
        aria-label="Lật trang sau"
        title="Lật trang sau"
        className="pixel-btn-sm inline-flex h-7 w-7 shrink-0 items-center justify-center bg-[#FFFCF2] text-[#291B16] hover:bg-[#D6EED9] disabled:cursor-not-allowed disabled:opacity-40"
      >
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  );
}

function PrintPreviewFallback2D({
  spec,
  sheets,
  maxPageNumber,
  turnedCount,
  onPrev,
  onNext,
  onJumpToTurned,
}: {
  spec: PrintPreviewSpec;
  sheets: BookletSheet[];
  maxPageNumber: number;
  turnedCount: number;
  onPrev: () => void;
  onNext: () => void;
  onJumpToTurned: (next: number) => void;
}) {
  const isLandscape = spec.paperOrientation === "landscape";
  return (
    <div>
      <div className="flex h-[280px] flex-col items-center justify-center rounded-lg border border-dashed border-[#D9C7AA] bg-[#FFFCF2] p-6 text-center">
        <div
          className={`mb-3 flex items-center justify-center rounded border border-[#D9C7AA] bg-white shadow-sm ${
            isLandscape ? "h-18 w-24" : "h-24 w-18"
          }`}
        >
          <span className="font-mono text-xs font-semibold text-[#176347]">
            {spec.paperSize}
          </span>
        </div>
        <p className="text-xs font-semibold text-[#291B16]">
          {spec.paperSize} ·{" "}
          {ORIENTATION_LABELS[spec.paperOrientation ?? "portrait"]} ·{" "}
          {spec.sides === "duplex" ? "In 2 mặt" : "In 1 mặt"} ·{" "}
          {spec.colorMode === "color" ? "In màu" : "Đen trắng"}
        </p>
        <p className="mt-1 text-xs text-[#685046]">
          {COVER_LABELS[spec.coverType]} · {FINISHING_LABELS[spec.finishing]}
        </p>
      </div>

      <CompactPagerBar
        sheets={sheets}
        turnedCount={turnedCount}
        maxPageNumber={maxPageNumber}
        onPrev={onPrev}
        onNext={onNext}
        onJumpToTurned={onJumpToTurned}
      />
    </div>
  );
}

interface TextureSlot {
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
  material: THREE.MeshStandardNodeMaterial;
  lastKey: string;
}

function createTextureSlot(
  side: THREE.Side,
  roughness: number,
  width: number,
  height: number,
  track: <T extends { dispose: () => void }>(item: T) => T,
): TextureSlot {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const texture = track(new THREE.CanvasTexture(canvas));
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;

  const material = track(
    new THREE.MeshStandardNodeMaterial({
      map: texture,
      roughness,
      metalness: 0.0,
      side,
    }),
  );

  return { canvas, texture, material, lastKey: "" };
}

interface BookletRuntimeController {
  setDesiredTurned: (count: number) => void;
  invalidateTextures: () => void;
  step: (dt: number) => void;
}

export default function PrintBookletCanvas({
  spec,
}: {
  spec: PrintPreviewSpec;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [backendLabel, setBackendLabel] = useState<"WebGPU" | "WebGL2" | null>(
    null,
  );
  const [failed, setFailed] = useState(false);
  const [pdfOpening, setPdfOpening] = useState(false);

  const selectedPagesKey = (spec.selectedPages ?? []).join(",");
  const { sheets, maxPageNumber } = useMemo(
    () => buildBookletSheets(spec),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      spec.coverType,
      spec.sides,
      spec.pagesPerSide,
      spec.physicalSheets,
      selectedPagesKey,
    ],
  );

  const [turnedCount, setTurnedCount] = useState(0);
  const desiredTurnedRef = useRef(0);

  useEffect(() => {
    setTurnedCount((prev) => {
      const clamped = Math.min(prev, sheets.length);
      desiredTurnedRef.current = clamped;
      return clamped;
    });
  }, [sheets.length]);

  const pdfSessionRef = useRef<LazyPdfDocumentSession | null>(null);
  const imageSessionRef = useRef<LazyImageSession | null>(null);
  const renderEpochRef = useRef(0);
  const userOrbitedRef = useRef(false);
  const framingStateRef = useRef<{
    paperSize: string;
    isLandscape: boolean;
    stackThickness: number;
    key: string;
  }>({
    paperSize: spec.paperSize,
    isLandscape: spec.paperOrientation === "landscape",
    stackThickness: 0.05,
    key: "",
  });

  const sceneRefs = useRef<{
    group: THREE.Group;
    controls: OrbitControls;
    camera: THREE.PerspectiveCamera;
    disposables: Array<{ dispose: () => void }>;
    controller: BookletRuntimeController | null;
  } | null>(null);

  // Open persistent PDF session only when PDF File identity changes
  useEffect(() => {
    pdfSessionRef.current?.dispose();
    pdfSessionRef.current = null;

    if (spec.jobKind !== "pdf" || !spec.pdfFile) {
      setPdfOpening(false);
      return;
    }

    let cancelled = false;
    setPdfOpening(true);
    const file = spec.pdfFile;

    void LazyPdfDocumentSession.open(file)
      .then((session) => {
        if (cancelled) {
          session.dispose();
          return;
        }
        pdfSessionRef.current = session;
        setPdfOpening(false);
        renderEpochRef.current += 1;
        sceneRefs.current?.controller?.invalidateTextures();
      })
      .catch(() => {
        if (!cancelled) {
          setPdfOpening(false);
        }
      });

    return () => {
      cancelled = true;
      pdfSessionRef.current?.dispose();
      pdfSessionRef.current = null;
    };
  }, [spec.jobKind, spec.pdfFile]);

  // Open lazy image bundle session only when image files list changes
  const imageFilesKey = (spec.imageFiles ?? [])
    .map((f) => `${f.name}:${f.size}:${f.lastModified}`)
    .join("|");

  useEffect(() => {
    imageSessionRef.current?.dispose();
    imageSessionRef.current = null;

    if (
      spec.jobKind !== "image_bundle" ||
      !spec.imageFiles ||
      spec.imageFiles.length === 0
    ) {
      return;
    }

    const session = new LazyImageSession(spec.imageFiles);
    imageSessionRef.current = session;
    renderEpochRef.current += 1;
    sceneRefs.current?.controller?.invalidateTextures();

    return () => {
      session.dispose();
      if (imageSessionRef.current === session) {
        imageSessionRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec.jobKind, imageFilesKey]);

  // Initialize WebGPURenderer + Scene once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let disposed = false;
    let renderer: THREE.WebGPURenderer | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let timer: THREE.Timer | null = null;
    let controls: OrbitControls | null = null;

    async function setup() {
      if (!container) return;
      try {
        const width = Math.max(240, container.clientWidth);
        const height = Math.max(240, container.clientHeight);

        renderer = new THREE.WebGPURenderer({ antialias: true, alpha: true });
        await renderer.init();

        if (disposed) {
          renderer.dispose();
          return;
        }

        const backend = renderer.backend as { isWebGPUBackend?: boolean };
        setBackendLabel(backend?.isWebGPUBackend ? "WebGPU" : "WebGL2");

        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(width, height);
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFShadowMap;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.05;

        renderer.domElement.style.display = "block";
        renderer.domElement.style.width = "100%";
        renderer.domElement.style.height = "100%";
        renderer.domElement.style.cursor = "grab";
        container.replaceChildren(renderer.domElement);

        const scene = new THREE.Scene();

        const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 50);
        const initialFraming = getBookletCameraFraming({
          paperSize: spec.paperSize,
          isLandscape: spec.paperOrientation === "landscape",
          aspect: width / Math.max(1, height),
          stackThickness: framingStateRef.current.stackThickness,
        });
        camera.position.set(...initialFraming.position);

        const hemi = new THREE.HemisphereLight(0xfffdf8, 0xd4cec2, 1.55);
        scene.add(hemi);

        const keyLight = new THREE.DirectionalLight(0xffffff, 2.1);
        keyLight.position.set(3.4, 5.5, 4.0);
        keyLight.castShadow = true;
        keyLight.shadow.mapSize.set(1024, 1024);
        keyLight.shadow.camera.near = 1;
        keyLight.shadow.camera.far = 15;
        keyLight.shadow.camera.left = -3.4;
        keyLight.shadow.camera.right = 3.4;
        keyLight.shadow.camera.top = 3.4;
        keyLight.shadow.camera.bottom = -3.4;
        keyLight.shadow.bias = -0.0005;
        scene.add(keyLight);

        const rimLight = new THREE.DirectionalLight(0xdbeafe, 0.75);
        rimLight.position.set(-3.0, 2.0, -3.0);
        scene.add(rimLight);

        const groundGeo = new THREE.PlaneGeometry(12, 12);
        const groundMat = new THREE.ShadowMaterial({ opacity: 0.14 });
        const ground = new THREE.Mesh(groundGeo, groundMat);
        ground.rotation.x = -Math.PI / 2;
        ground.position.y = -0.02;
        ground.receiveShadow = true;
        scene.add(ground);

        const bookletGroup = new THREE.Group();
        scene.add(bookletGroup);

        controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = true;
        controls.dampingFactor = 0.08;
        controls.enablePan = false;
        controls.minDistance = 2.1;
        controls.maxDistance = Math.max(8.5, initialFraming.distance * 1.6);
        controls.maxPolarAngle = Math.PI / 2 - 0.08;
        controls.target.set(...initialFraming.target);
        controls.update();
        controls.addEventListener("start", () => {
          userOrbitedRef.current = true;
        });

        sceneRefs.current = {
          group: bookletGroup,
          controls,
          camera,
          disposables: [groundGeo, groundMat],
          controller: null,
        };

        const prefersReducedMotion = window.matchMedia(
          "(prefers-reduced-motion: reduce)",
        ).matches;

        timer = new THREE.Timer();
        timer.connect(document);

        let elapsed = 0;
        const activeRenderer = renderer;
        const activeControls = controls;
        activeRenderer.setAnimationLoop(() => {
          if (disposed || !timer) return;
          timer.update();
          const dt = Math.min(timer.getDelta(), 0.05);
          elapsed += dt;
          if (!prefersReducedMotion) {
            bookletGroup.position.y = Math.sin(elapsed * 1.4) * 0.015;
          }
          sceneRefs.current?.controller?.step(dt);
          activeControls.update();
          activeRenderer.render(scene, camera);
        });

        resizeObserver = new ResizeObserver((entries) => {
          const rect = entries[0]?.contentRect;
          if (!rect || rect.width === 0 || rect.height === 0) return;
          const nextAspect = rect.width / rect.height;
          camera.aspect = nextAspect;
          camera.updateProjectionMatrix();
          activeRenderer.setSize(rect.width, rect.height);
          const f = framingStateRef.current;
          const nextFraming = getBookletCameraFraming({
            paperSize: f.paperSize,
            isLandscape: f.isLandscape,
            aspect: nextAspect,
            stackThickness: f.stackThickness,
          });
          activeControls.maxDistance = Math.max(8.5, nextFraming.distance * 1.6);
          if (!userOrbitedRef.current) {
            camera.position.set(...nextFraming.position);
            activeControls.target.set(...nextFraming.target);
            activeControls.update();
          }
        });
        resizeObserver.observe(container);
      } catch {
        if (!disposed) {
          setFailed(true);
        }
      }
    }

    void setup();

    return () => {
      disposed = true;
      resizeObserver?.disconnect();
      timer?.dispose();
      controls?.dispose();
      if (sceneRefs.current) {
        for (const d of sceneRefs.current.disposables) {
          d.dispose();
        }
        sceneRefs.current = null;
      }
      if (renderer) {
        renderer.setAnimationLoop(null);
        renderer.dispose();
      }
    };
  }, []);

  // Build 3D booklet meshes & fixed 4-slot lazy texture controller
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs || !backendLabel) return;

    const { group, disposables } = refs;
    let effectDisposed = false;
    renderEpochRef.current += 1;

    while (group.children.length > 0) {
      group.remove(group.children[0]);
    }
    while (disposables.length > 2) {
      const item = disposables.pop();
      item?.dispose();
    }

    const track = <T extends { dispose: () => void }>(item: T): T => {
      disposables.push(item);
      return item;
    };

    const isLandscape = spec.paperOrientation === "landscape";
    const dims = PAPER_DIMENSIONS[spec.paperSize] ?? PAPER_DIMENSIONS.A4;
    const w = isLandscape ? dims.h : dims.w;
    const h = isLandscape ? dims.w : dims.h;
    const texW = isLandscape ? TEXTURE_H : TEXTURE_W;
    const texH = isLandscape ? TEXTURE_W : TEXTURE_H;

    const backCoverThickness =
      spec.coverType === "colored_cardstock" ||
      spec.coverType === "thick_cardstock"
        ? spec.coverType === "thick_cardstock"
          ? 0.022
          : 0.014
        : 0;

    const maxStackThickness =
      backCoverThickness +
      sheets.reduce((sum, s) => sum + (s.isClearPlastic ? 0 : s.thickness), 0);

    const framingKey = `${spec.paperSize}:${isLandscape ? "L" : "P"}:${Math.round(maxStackThickness * 12)}`;
    const prevKey = framingStateRef.current.key;
    const framingChanged = prevKey !== framingKey;
    framingStateRef.current = {
      paperSize: spec.paperSize,
      isLandscape,
      stackThickness: maxStackThickness,
      key: framingKey,
    };

    const nextFraming = getBookletCameraFraming({
      paperSize: spec.paperSize,
      isLandscape,
      aspect: refs.camera.aspect || 400 / 280,
      stackThickness: maxStackThickness,
    });
    refs.controls.maxDistance = Math.max(8.5, nextFraming.distance * 1.6);
    if (framingChanged) {
      userOrbitedRef.current = false;
      refs.camera.position.set(...nextFraming.position);
      refs.controls.target.set(...nextFraming.target);
      refs.controls.update();
    }

    // Shared edge & backing materials
    const edgeCanvas = document.createElement("canvas");
    edgeCanvas.width = 128;
    edgeCanvas.height = 128;
    drawPaperEdgeTexture(edgeCanvas, spec.physicalSheets);
    const edgeTex = track(new THREE.CanvasTexture(edgeCanvas));
    edgeTex.colorSpace = THREE.SRGBColorSpace;

    const edgeMat = track(
      new THREE.MeshStandardNodeMaterial({
        map: edgeTex,
        roughness: 0.9,
        metalness: 0.0,
      }),
    );
    const bottomPaperMat = track(
      new THREE.MeshStandardNodeMaterial({
        color: 0xf4f0e6,
        roughness: 0.9,
        metalness: 0.0,
      }),
    );

    const acetateFlipFrontMat = track(
      new THREE.MeshPhysicalNodeMaterial({
        color: 0xeef6ff,
        transparent: true,
        opacity: 0.34,
        roughness: 0.08,
        metalness: 0.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        ior: 1.49,
        side: THREE.FrontSide,
      }),
    );
    const acetateFlipBackMat = track(
      new THREE.MeshPhysicalNodeMaterial({
        color: 0xeef6ff,
        transparent: true,
        opacity: 0.34,
        roughness: 0.08,
        metalness: 0.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        ior: 1.49,
        side: THREE.BackSide,
      }),
    );

    const coverSideColor =
      spec.coverType === "colored_cardstock" ? 0xbfdbfe : 0xd6cfc2;
    const coverSideMat = track(
      new THREE.MeshStandardNodeMaterial({
        color: coverSideColor,
        roughness: 0.72,
      }),
    );

    // Fixed 4 texture slots (never scales with page count)
    const leftTopSlot = createTextureSlot(
      THREE.FrontSide,
      0.78,
      texW,
      texH,
      track,
    );
    const rightTopSlot = createTextureSlot(
      THREE.FrontSide,
      0.78,
      texW,
      texH,
      track,
    );
    const turnFrontSlot = createTextureSlot(
      THREE.FrontSide,
      0.78,
      texW,
      texH,
      track,
    );
    const turnBackSlot = createTextureSlot(
      THREE.BackSide,
      0.8,
      texW,
      texH,
      track,
    );

    if (backCoverThickness > 0) {
      const backCoverGeo = track(
        new THREE.BoxGeometry(w + 0.02, backCoverThickness, h + 0.024),
      );
      const backCoverMesh = new THREE.Mesh(backCoverGeo, coverSideMat);
      backCoverMesh.position.set(w / 2 + 0.008, backCoverThickness / 2, 0);
      backCoverMesh.castShadow = true;
      backCoverMesh.receiveShadow = true;
      group.add(backCoverMesh);
    }

    const unitBoxGeo = track(new THREE.BoxGeometry(w, 1, h));

    const rightStackMaterials: THREE.Material[] = [
      edgeMat,
      edgeMat,
      rightTopSlot.material,
      bottomPaperMat,
      edgeMat,
      edgeMat,
    ];
    const rightStackMesh = new THREE.Mesh(unitBoxGeo, rightStackMaterials);
    rightStackMesh.castShadow = true;
    rightStackMesh.receiveShadow = true;
    group.add(rightStackMesh);

    const leftStackMaterials: THREE.Material[] = [
      edgeMat,
      edgeMat,
      leftTopSlot.material,
      bottomPaperMat,
      edgeMat,
      edgeMat,
    ];
    const leftStackMesh = new THREE.Mesh(unitBoxGeo, leftStackMaterials);
    leftStackMesh.castShadow = true;
    leftStackMesh.receiveShadow = true;
    leftStackMesh.visible = false;
    group.add(leftStackMesh);

    const acetateCoverGeo = track(
      new THREE.BoxGeometry(w + 0.014, 0.007, h + 0.016),
    );
    const rightAcetateMesh = new THREE.Mesh(acetateCoverGeo, acetateFlipFrontMat);
    rightAcetateMesh.castShadow = true;
    rightAcetateMesh.visible = false;
    group.add(rightAcetateMesh);

    const leftAcetateMesh = new THREE.Mesh(acetateCoverGeo, acetateFlipFrontMat);
    leftAcetateMesh.castShadow = true;
    leftAcetateMesh.visible = false;
    group.add(leftAcetateMesh);

    const turningGeo = track(
      new THREE.PlaneGeometry(w, h, FLIP_SEGMENTS_X, 1),
    );
    const posAttr = turningGeo.attributes.position as THREE.BufferAttribute;
    const vertCount = posAttr.count;
    const origUIndex = new Uint16Array(vertCount);
    const origZ = new Float32Array(vertCount);
    for (let i = 0; i < vertCount; i++) {
      const vx = posAttr.getX(i);
      const vy = posAttr.getY(i);
      origUIndex[i] = Math.round(((vx + w / 2) / w) * FLIP_SEGMENTS_X);
      origZ[i] = -vy;
    }

    const turningFrontMesh = new THREE.Mesh(
      turningGeo,
      turnFrontSlot.material,
    );
    turningFrontMesh.castShadow = true;
    turningFrontMesh.receiveShadow = true;
    turningFrontMesh.visible = false;
    group.add(turningFrontMesh);

    const turningBackMesh = new THREE.Mesh(turningGeo, turnBackSlot.material);
    turningBackMesh.castShadow = true;
    turningBackMesh.receiveShadow = true;
    turningBackMesh.visible = false;
    group.add(turningBackMesh);

    if (spec.finishing === "spiral_bind") {
      const coilCount = 11;
      const coilRadius = Math.max(0.056, maxStackThickness * 0.62 + 0.032);
      const torusGeo = track(new THREE.TorusGeometry(coilRadius, 0.01, 10, 24));
      const coilMat = track(
        new THREE.MeshStandardNodeMaterial({
          color: 0xcbd5e1,
          metalness: 0.9,
          roughness: 0.22,
        }),
      );
      for (let i = 0; i < coilCount; i++) {
        const zPos = -h * 0.43 + (i / (coilCount - 1)) * (h * 0.86);
        const ring = new THREE.Mesh(torusGeo, coilMat);
        ring.position.set(0, Math.max(0.035, maxStackThickness * 0.5), zPos);
        ring.rotation.y = Math.PI / 2;
        ring.rotation.x = 0.1;
        ring.castShadow = true;
        group.add(ring);
      }
    } else if (spec.finishing === "tape_bind") {
      const tapeMat = track(
        new THREE.MeshStandardNodeMaterial({
          color: 0x1e293b,
          roughness: 0.85,
          metalness: 0.05,
        }),
      );
      const spineStripGeo = track(
        new THREE.BoxGeometry(0.026, maxStackThickness + 0.014, h + 0.026),
      );
      const spineStrip = new THREE.Mesh(spineStripGeo, tapeMat);
      spineStrip.position.set(0, (maxStackThickness + 0.01) / 2, 0);
      spineStrip.castShadow = true;
      group.add(spineStrip);
    } else if (spec.finishing === "staple") {
      const stapleGeo = track(new THREE.BoxGeometry(0.11, 0.011, 0.016));
      const metalMat = track(
        new THREE.MeshStandardNodeMaterial({
          color: 0xd4d4d8,
          metalness: 0.92,
          roughness: 0.2,
        }),
      );
      const staple = new THREE.Mesh(stapleGeo, metalMat);
      staple.position.set(0.08, maxStackThickness + 0.007, -h / 2 + 0.12);
      staple.rotation.y = Math.PI / 4;
      staple.castShadow = true;
      group.add(staple);
    } else if (spec.finishing === "laminate") {
      const lamGeo = track(
        new THREE.BoxGeometry(w + 0.07, maxStackThickness + 0.014, h + 0.07),
      );
      const lamMat = track(
        new THREE.MeshPhysicalNodeMaterial({
          color: 0xf8fafc,
          transparent: true,
          opacity: 0.22,
          roughness: 0.04,
          metalness: 0.0,
          clearcoat: 1.0,
          clearcoatRoughness: 0.04,
          ior: 1.5,
        }),
      );
      const lamMesh = new THREE.Mesh(lamGeo, lamMat);
      lamMesh.position.set(w / 2, maxStackThickness / 2, 0);
      group.add(lamMesh);
    }

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;

    let settledCount = Math.min(desiredTurnedRef.current, sheets.length);
    let desiredCount = settledCount;
    let turningIdx: number | null = null;
    let turnDirection: 1 | -1 = 1;
    let turnProgress = 0;

    const colX = new Float32Array(FLIP_SEGMENTS_X + 1);
    const colY = new Float32Array(FLIP_SEGMENTS_X + 1);

    function getCachedSourcesForFace(face: SheetFaceSpec): {
      sources: Array<CanvasImageSource | null>;
      loading: boolean;
      cacheSig: string;
    } {
      if (face.variant !== "page" || face.pageNumbers.length === 0) {
        return { sources: [], loading: false, cacheSig: "static" };
      }

      if (spec.jobKind === "pdf" && pdfSessionRef.current) {
        const session = pdfSessionRef.current;
        const sources = face.pageNumbers.map((p) =>
          session.getCachedPage(p, texW, texH),
        );
        const loading = sources.some((s) => s === null);
        const cacheSig = sources.map((s) => (s ? "1" : "0")).join("");
        return { sources, loading, cacheSig };
      }

      if (spec.jobKind === "image_bundle" && imageSessionRef.current) {
        const session = imageSessionRef.current;
        const sources = face.pageNumbers.map((p) => session.getCachedImage(p));
        const loading = sources.some((s) => s === null);
        const cacheSig = sources.map((s) => (s ? "1" : "0")).join("");
        return { sources, loading, cacheSig };
      }

      return { sources: [], loading: false, cacheSig: "proc" };
    }

    const queuedPrefetch = new Set<number>();

    function ensurePageRendered(pageNumber: number) {
      if (queuedPrefetch.has(pageNumber)) return;

      if (spec.jobKind === "pdf" && pdfSessionRef.current) {
        const session = pdfSessionRef.current;
        if (
          pageNumber < 1 ||
          pageNumber > session.numPages ||
          session.getCachedPage(pageNumber, texW, texH)
        ) {
          return;
        }
        queuedPrefetch.add(pageNumber);
        const epoch = renderEpochRef.current;
        void session
          .renderPage(pageNumber, texW, texH)
          .then(() => {
            queuedPrefetch.delete(pageNumber);
            if (!effectDisposed && epoch === renderEpochRef.current) {
              invalidateSlots();
            }
          })
          .catch(() => {
            queuedPrefetch.delete(pageNumber);
          });
      } else if (spec.jobKind === "image_bundle" && imageSessionRef.current) {
        const session = imageSessionRef.current;
        if (session.getCachedImage(pageNumber)) return;
        queuedPrefetch.add(pageNumber);
        const epoch = renderEpochRef.current;
        void session
          .loadImage(pageNumber)
          .then(() => {
            queuedPrefetch.delete(pageNumber);
            if (!effectDisposed && epoch === renderEpochRef.current) {
              invalidateSlots();
            }
          })
          .catch(() => {
            queuedPrefetch.delete(pageNumber);
          });
      }
    }

    function prefetchAround(sheetIndices: number[]) {
      for (const idx of sheetIndices) {
        const sheet = sheets[idx];
        if (!sheet) continue;
        for (const p of sheet.front.pageNumbers) ensurePageRendered(p);
        for (const p of sheet.back.pageNumbers) ensurePageRendered(p);
      }
    }

    function paintSlot(
      slot: TextureSlot,
      sheetIdx: number,
      face: SheetFaceSpec,
      mirrorHorizontal: boolean,
    ) {
      const { sources, loading, cacheSig } = getCachedSourcesForFace(face);
      const nextKey = `${renderEpochRef.current}:${sheetIdx}:${face.variant}:${face.pageNumbers.join("-")}:${cacheSig}:${mirrorHorizontal ? 1 : 0}`;
      if (slot.lastKey === nextKey) return;
      slot.lastKey = nextKey;

      drawPageTexture(slot.canvas, {
        colorMode: spec.colorMode,
        pagesPerSide: spec.pagesPerSide,
        coverType: face.variant === "cover" ? spec.coverType : "none",
        titleLabel: spec.titleLabel,
        sourceCanvases: sources,
        pageNumbers: face.pageNumbers,
        variant: face.variant,
        mirrorHorizontal,
        isLoading: loading,
        isOfficePlaceholder: spec.jobKind === "office",
      });
      slot.texture.needsUpdate = true;

      if (loading) {
        for (const p of face.pageNumbers) {
          ensurePageRendered(p);
        }
      }
    }

    function invalidateSlots() {
      leftTopSlot.lastKey = "";
      rightTopSlot.lastKey = "";
      turnFrontSlot.lastKey = "";
      turnBackSlot.lastKey = "";
    }

    function sumOpaqueThickness(startIdx: number, endExclusive: number): number {
      let total = 0;
      for (let i = startIdx; i < endExclusive; i++) {
        if (!sheets[i]?.isClearPlastic) {
          total += sheets[i].thickness;
        }
      }
      return total;
    }

    function findTopOpaqueIndex(startIdx: number, endExclusive: number): number {
      for (let i = startIdx; i < endExclusive; i++) {
        if (!sheets[i]?.isClearPlastic) return i;
      }
      return -1;
    }

    function findLastOpaqueIndex(startIdx: number, endExclusive: number): number {
      for (let i = endExclusive - 1; i >= startIdx; i--) {
        if (!sheets[i]?.isClearPlastic) return i;
      }
      return -1;
    }

    function deformTurningMesh(
      t: number,
      dir: 1 | -1,
      startY: number,
      endY: number,
    ) {
      const easeT = t * t * (3 - 2 * t);
      const curlAmp = Math.sin(Math.PI * easeT);
      const hingeY =
        THREE.MathUtils.lerp(startY, endY, easeT) + curlAmp * 0.036;
      const ds = w / FLIP_SEGMENTS_X;

      let cx = 0;
      let cy = hingeY;
      colX[0] = cx;
      colY[0] = cy;

      for (let ix = 1; ix <= FLIP_SEGMENTS_X; ix++) {
        const frac = (ix - 0.5) / FLIP_SEGMENTS_X;
        const lag = -0.38 * dir * curlAmp * Math.pow(frac, 0.85);
        const theta = THREE.MathUtils.clamp(
          Math.PI * easeT + lag,
          0,
          Math.PI,
        );
        cx += Math.cos(theta) * ds;
        cy += Math.sin(theta) * ds;
        colX[ix] = cx;
        colY[ix] = cy;
      }

      for (let i = 0; i < vertCount; i++) {
        const ci = origUIndex[i];
        posAttr.setXYZ(i, colX[ci], colY[ci], origZ[i]);
      }
      posAttr.needsUpdate = true;
      turningGeo.computeVertexNormals();
    }

    let lastPrefetchCenter = -1;

    function syncVisualState(dt: number) {
      const leftEnd = turningIdx !== null ? turningIdx : settledCount;
      const rightStart = turningIdx !== null ? turningIdx + 1 : settledCount;

      const leftOpaqueThick = sumOpaqueThickness(0, leftEnd);
      const rightOpaqueThick = sumOpaqueThickness(rightStart, sheets.length);

      const leftTopSheetIdx = findLastOpaqueIndex(0, leftEnd);
      if (leftOpaqueThick > 0 && leftTopSheetIdx >= 0) {
        leftStackMesh.visible = true;
        leftStackMesh.scale.y = leftOpaqueThick;
        leftStackMesh.position.set(-w / 2, leftOpaqueThick / 2, 0);
        paintSlot(leftTopSlot, leftTopSheetIdx, sheets[leftTopSheetIdx].back, false);
        leftStackMaterials[0] =
          sheets[leftTopSheetIdx]?.front.variant === "cover"
            ? coverSideMat
            : edgeMat;
      } else {
        leftStackMesh.visible = false;
      }

      const rightTopSheetIdx = findTopOpaqueIndex(rightStart, sheets.length);
      if (rightOpaqueThick > 0 && rightTopSheetIdx >= 0) {
        rightStackMesh.visible = true;
        rightStackMesh.scale.y = rightOpaqueThick;
        rightStackMesh.position.set(
          w / 2,
          backCoverThickness + rightOpaqueThick / 2,
          0,
        );
        paintSlot(
          rightTopSlot,
          rightTopSheetIdx,
          sheets[rightTopSheetIdx].front,
          false,
        );
        rightStackMaterials[0] =
          sheets[rightTopSheetIdx]?.front.variant === "cover"
            ? coverSideMat
            : edgeMat;
      } else {
        rightStackMesh.visible = false;
      }

      const rightHasAcetate =
        rightStart === 0 && Boolean(sheets[0]?.isClearPlastic);
      if (rightHasAcetate) {
        rightAcetateMesh.visible = true;
        rightAcetateMesh.position.set(
          w / 2,
          backCoverThickness + rightOpaqueThick + 0.008,
          0,
        );
      } else {
        rightAcetateMesh.visible = false;
      }

      const leftHasAcetate = leftEnd === 1 && Boolean(sheets[0]?.isClearPlastic);
      if (leftHasAcetate) {
        leftAcetateMesh.visible = true;
        leftAcetateMesh.position.set(-w / 2, 0.005, 0);
      } else {
        leftAcetateMesh.visible = false;
      }

      if (turningIdx !== null && sheets[turningIdx]) {
        const activeSheet = sheets[turningIdx];
        if (activeSheet.isClearPlastic) {
          turningFrontMesh.material = acetateFlipFrontMat;
          turningBackMesh.material = acetateFlipBackMat;
        } else {
          turningFrontMesh.material = turnFrontSlot.material;
          turningBackMesh.material = turnBackSlot.material;
          paintSlot(turnFrontSlot, turningIdx, activeSheet.front, false);
          paintSlot(turnBackSlot, turningIdx, activeSheet.back, true);
        }
        turningFrontMesh.visible = true;
        turningBackMesh.visible = true;

        const startY = backCoverThickness + rightOpaqueThick + 0.004;
        const endY = leftOpaqueThick + 0.004;
        deformTurningMesh(turnProgress, turnDirection, startY, endY);
      } else {
        turningFrontMesh.visible = false;
        turningBackMesh.visible = false;
      }

      const prefetchCenter = turningIdx ?? settledCount;
      if (prefetchCenter !== lastPrefetchCenter) {
        lastPrefetchCenter = prefetchCenter;
        prefetchAround([
          prefetchCenter - 1,
          prefetchCenter,
          prefetchCenter + 1,
        ]);
      }

      const isClosed = settledCount === 0 && turningIdx === null;
      const targetX = isClosed ? -w * 0.5 : 0;
      if (dt > 0) {
        group.position.x += (targetX - group.position.x) * Math.min(1, dt * 7);
      } else {
        group.position.x = targetX;
      }
    }

    syncVisualState(0);

    refs.controller = {
      setDesiredTurned(next: number) {
        desiredCount = Math.max(0, Math.min(sheets.length, next));
      },
      invalidateTextures() {
        lastPrefetchCenter = -1;
        invalidateSlots();
      },
      step(dt: number) {
        if (turningIdx === null && settledCount !== desiredCount) {
          if (prefersReducedMotion) {
            settledCount = desiredCount;
          } else {
            const delta = desiredCount - settledCount;
            if (Math.abs(delta) > 1) {
              // Fast jump: snap to adjacent sheet then play 1 smooth turn into target
              settledCount = delta > 0 ? desiredCount - 1 : desiredCount + 1;
            }
            if (settledCount < desiredCount) {
              turningIdx = settledCount;
              turnDirection = 1;
              turnProgress = 0;
            } else if (settledCount > desiredCount) {
              turningIdx = settledCount - 1;
              turnDirection = -1;
              turnProgress = 1;
            }
          }
        }

        if (turningIdx !== null) {
          turnProgress += turnDirection * (dt / 0.52);

          if (turnDirection === 1 && turnProgress >= 1) {
            settledCount = turningIdx + 1;
            turningIdx = null;
          } else if (turnDirection === -1 && turnProgress <= 0) {
            settledCount = turningIdx;
            turningIdx = null;
          }
        }

        syncVisualState(dt);
      },
    };

    return () => {
      effectDisposed = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    backendLabel,
    sheets,
    spec.jobKind,
    spec.paperSize,
    spec.paperOrientation,
    spec.colorMode,
    spec.sides,
    spec.pagesPerSide,
    spec.coverType,
    spec.finishing,
    spec.physicalSheets,
    spec.titleLabel,
  ]);

  useEffect(() => {
    desiredTurnedRef.current = turnedCount;
    sceneRefs.current?.controller?.setDesiredTurned(turnedCount);
  }, [turnedCount]);

  function handlePrevPage() {
    setTurnedCount((prev) => Math.max(0, prev - 1));
  }

  function handleNextPage() {
    setTurnedCount((prev) => Math.min(sheets.length, prev + 1));
  }

  function handleJumpToTurned(next: number) {
    setTurnedCount(Math.max(0, Math.min(sheets.length, next)));
  }

  function handleResetView() {
    if (!sceneRefs.current) return;
    userOrbitedRef.current = false;
    const f = framingStateRef.current;
    const framing = getBookletCameraFraming({
      paperSize: f.paperSize,
      isLandscape: f.isLandscape,
      aspect: sceneRefs.current.camera.aspect || 400 / 280,
      stackThickness: f.stackThickness,
    });
    sceneRefs.current.camera.position.set(...framing.position);
    sceneRefs.current.controls.target.set(...framing.target);
    sceneRefs.current.controls.update();
  }

  return (
    <div>
      {failed ? (
        <PrintPreviewFallback2D
          spec={spec}
          sheets={sheets}
          maxPageNumber={maxPageNumber}
          turnedCount={turnedCount}
          onPrev={handlePrevPage}
          onNext={handleNextPage}
          onJumpToTurned={handleJumpToTurned}
        />
      ) : (
        <>
          <div className="relative h-[280px] w-full overflow-hidden border-2 border-[#291B16] bg-[#F2E3C5]">
            <div ref={containerRef} className="h-full w-full" />

            <div className="pointer-events-none absolute top-2.5 left-2.5 flex items-center gap-1.5">
              <span className="border-2 border-[#291B16] bg-[#291B16] px-2 py-0.5 font-pixel text-[10px] text-[#FFFCF2]">
                {backendLabel ?? "LOADING..."}
              </span>
              {pdfOpening ? (
                <span className="border-2 border-[#104632] bg-[#D6EED9] px-2 py-0.5 text-[10px] font-semibold text-[#104632]">
                  Đang mở PDF...
                </span>
              ) : null}
            </div>

            <button
              type="button"
              onClick={handleResetView}
              title="Đặt lại góc nhìn 3D"
              className="pixel-btn-sm absolute top-2.5 right-2.5 flex items-center gap-1 bg-[#FFFCF2] px-2 py-1 text-[11px] font-semibold text-[#291B16] hover:bg-[#FFF3D9]"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Đặt lại</span>
            </button>
          </div>

          <CompactPagerBar
            sheets={sheets}
            turnedCount={turnedCount}
            maxPageNumber={maxPageNumber}
            onPrev={handlePrevPage}
            onNext={handleNextPage}
            onJumpToTurned={handleJumpToTurned}
          />
        </>
      )}

      {spec.jobKind === "office" ? (
        <p className="mt-1.5 text-[11px] text-[#685046]">
          Mô phỏng bố cục giấy — định dạng Word/Excel không hiển thị nội dung chữ trên trình duyệt.
        </p>
      ) : null}

      {spec.pdfLoadError ? (
        <p className="mt-1.5 text-[11px] text-[#984500]">
          Không đọc được nội dung PDF (có mật khẩu hoặc lỗi cấu trúc) — đang xem mô phỏng giấy.
        </p>
      ) : null}
    </div>
  );
}
